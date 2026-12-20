"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// Thermal / throttle detector (READ-ONLY): watches temperature and carrier count, never changes
// throttling or power. GET reports current state, today's figures, recent throttle events and a
// downsampled temperature series. POST saves the config only.
const CGI = "/cgi-bin/quecmanager/monitoring/thermal.sh";

export type ThermalState = "normal" | "warm" | "throttling";
export type ThermalRange = "24h" | "7d" | "30d";
export const THERMAL_RANGES: readonly ThermalRange[] = ["24h", "7d", "30d"];

export interface ThermalConfig {
  enabled: boolean;
  warn_c: number;
  throttle_c: number;
}

export interface ThermalCurrent {
  temp: number;
  state: ThermalState;
  carriers: number;
  /** Max carrier count seen while cool; the yardstick for the throttle estimate. */
  baseline_carriers: number;
}

export interface ThermalToday {
  peak_c: number | null;
  minutes_warm: number;
  minutes_throttling: number;
}

export interface ThermalEvent {
  t: number;
  state: ThermalState;
  prev: ThermalState | null;
  temp: number;
  carriers: number;
  baseline_carriers: number;
  duration_s: number;
}

export interface ThermalSample {
  t: number;
  temp: number;
  carriers: number;
  state: ThermalState;
}

export interface ThermalData {
  config: ThermalConfig;
  current: ThermalCurrent | null;
  today: ThermalToday;
  events: ThermalEvent[];
  series: ThermalSample[];
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const STATES = new Set<string>(["normal", "warm", "throttling"]);
const asState = (v: unknown, d: ThermalState = "normal"): ThermalState => (typeof v === "string" && STATES.has(v) ? (v as ThermalState) : d);

function config(v: unknown): ThermalConfig {
  const c = rec(v);
  return { enabled: c.enabled === true, warn_c: num(c.warn_c, 70), throttle_c: num(c.throttle_c, 80) };
}

function current(v: unknown): ThermalCurrent | null {
  if (!v || typeof v !== "object") return null;
  const c = rec(v);
  if (typeof c.temp !== "number") return null;
  return { temp: c.temp, state: asState(c.state), carriers: num(c.carriers), baseline_carriers: num(c.baseline_carriers) };
}

function events(v: unknown): ThermalEvent[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => {
    const o = rec(e);
    if (typeof o.t !== "number") return [];
    return [
      {
        t: o.t,
        state: asState(o.state),
        prev: typeof o.prev === "string" && STATES.has(o.prev) ? (o.prev as ThermalState) : null,
        temp: num(o.temp),
        carriers: num(o.carriers),
        baseline_carriers: num(o.baseline_carriers),
        duration_s: num(o.duration_s),
      },
    ];
  });
}

function series(v: unknown): ThermalSample[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => {
    const o = rec(e);
    if (typeof o.t !== "number" || typeof o.temp !== "number") return [];
    return [{ t: o.t, temp: o.temp, carriers: num(o.carriers), state: asState(o.state) }];
  });
}

function parse(json: Record<string, unknown>): ThermalData {
  const today = rec(json.today);
  return {
    config: config(json.config),
    current: current(json.current),
    today: {
      peak_c: numOrNull(today.peak_c),
      minutes_warm: num(today.minutes_warm),
      minutes_throttling: num(today.minutes_throttling),
    },
    events: events(json.events),
    series: series(json.series),
  };
}

export function useThermal() {
  const [data, setData] = useState<ThermalData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [range, setRange] = useState<ThermalRange>("24h");
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async (r: ThermalRange, silent = false): Promise<boolean> => {
    if (!silent) setIsLoading(true);
    try {
      const res = await authFetch(`${CGI}?range=${r}`);
      const json = await res.json();
      if (!mounted.current) return true;
      if (!json?.success) throw new Error("failed");
      setData(parse(json));
      setFailed(false);
      return true;
    } catch {
      if (mounted.current && !silent) setFailed(true);
      return false;
    } finally {
      if (mounted.current && !silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [load, range]);

  const save = useCallback(
    async (cfg: ThermalConfig): Promise<MutationResult> => {
      setIsSaving(true);
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "save", ...cfg }),
        });
        const json = await res.json();
        if (!mounted.current) return { ok: false, error: null };
        await load(range, true);
        return json?.success
          ? { ok: true, error: null }
          : { ok: false, error: typeof json?.error === "string" ? json.error : "failed", detail: json?.detail ?? null };
      } catch {
        return { ok: false, error: "failed" };
      } finally {
        if (mounted.current) setIsSaving(false);
      }
    },
    [load, range],
  );

  return { data, isLoading, failed, isSaving, range, setRange, refresh: () => load(range), save };
}
