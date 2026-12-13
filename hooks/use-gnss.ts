"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// GNSS: config, live status, interference events, home and track days from one GET.
// Polls every 5 s only while the receiver is on and the tab is visible.
const CGI = "/cgi-bin/quecmanager/cellular/gnss.sh";
const POLL_MS = 5_000;

export interface GnssGeofence {
  enabled: boolean;
  radius_m: number;
}

export interface GnssConfig {
  enabled: boolean;
  time_sync: boolean;
  jam_alerts: boolean;
  track: boolean;
  geofence: GnssGeofence;
}

export type GnssFix = "none" | "2d" | "3d";
export type GnssInterferenceState = "ok" | "degraded" | "jammed" | "spoofed" | "unknown";
export type GnssConstellation = "gps" | "galileo" | "glonass" | "beidou" | "qzss";
export const GNSS_CONSTELLATIONS: readonly GnssConstellation[] = ["gps", "galileo", "glonass", "beidou", "qzss"];

export interface GnssSatellite {
  sys: string;
  prn: number;
  /** C/N0 in dB-Hz; null when the receiver tracks the satellite without a reading. */
  snr: number | null;
}

export interface GnssStatus {
  enabled: boolean;
  running: boolean;
  fix: GnssFix;
  lat: number | null;
  lon: number | null;
  alt_m: number | null;
  hdop: number | null;
  speed_kmh: number | null;
  sats_used: number | null;
  sats_view: number | null;
  cn0_avg: number | null;
  cn0_max: number | null;
  utc: number | null;
  clock_offset_s: number | null;
  time_synced_at: number | null;
  interference: { state: GnssInterferenceState; since: number | null };
  constellations: Record<GnssConstellation, number>;
  sats: GnssSatellite[];
}

export interface GnssEvent {
  t: number;
  state: GnssInterferenceState;
  prev: GnssInterferenceState | null;
  sats_view: number | null;
  cn0_avg: number | null;
  baseline_cn0: number | null;
  duration_s: number | null;
}

export interface GnssHome {
  lat: number;
  lon: number;
  /** Where the home came from: averaged GPS fixes, or a point marked on Tower Map. */
  source: "gps" | "map";
}

export interface GnssState {
  config: GnssConfig;
  status: GnssStatus | null;
  events: GnssEvent[];
  home: GnssHome | null;
  track_days: string[];
  gnssconfig: string | null;
}

export interface GnssTrackPoint {
  t: number;
  lat: number;
  lon: number;
  speed: number | null;
  net: string;
  band: string;
  rsrp: number | null;
  sinr: number | null;
}

type Json = Record<string, unknown>;
type CgiReply = { success?: boolean; error?: string; detail?: string };

/** A finite number, or a numeric string from a CSV-derived field; anything else is no reading. */
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const INTERFERENCE: readonly GnssInterferenceState[] = ["ok", "degraded", "jammed", "spoofed", "unknown"];
const asInterference = (v: unknown): GnssInterferenceState | null =>
  INTERFERENCE.includes(v as GnssInterferenceState) ? (v as GnssInterferenceState) : null;

const DEFAULT_CONFIG: GnssConfig = {
  enabled: false,
  time_sync: true,
  jam_alerts: true,
  track: false,
  geofence: { enabled: false, radius_m: 500 },
};

function parseConfig(raw: unknown): GnssConfig {
  const c = (raw ?? {}) as Json;
  const g = (c.geofence ?? {}) as Json;
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  return {
    enabled: bool(c.enabled, DEFAULT_CONFIG.enabled),
    time_sync: bool(c.time_sync, DEFAULT_CONFIG.time_sync),
    jam_alerts: bool(c.jam_alerts, DEFAULT_CONFIG.jam_alerts),
    track: bool(c.track, DEFAULT_CONFIG.track),
    geofence: {
      enabled: bool(g.enabled, DEFAULT_CONFIG.geofence.enabled),
      radius_m: num(g.radius_m) ?? DEFAULT_CONFIG.geofence.radius_m,
    },
  };
}

function parseStatus(raw: unknown): GnssStatus | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Json;
  const fix: GnssFix = s.fix === "2d" || s.fix === "3d" ? s.fix : "none";
  const inter = (s.interference ?? {}) as Json;
  // Per-constellation counts sit at the top level of the status file; a nested object is accepted too.
  const counts = (s.constellations && typeof s.constellations === "object" ? s.constellations : s) as Json;
  const constellations = Object.fromEntries(GNSS_CONSTELLATIONS.map((k) => [k, num(counts[k]) ?? 0])) as Record<
    GnssConstellation,
    number
  >;
  const sats: GnssSatellite[] = Array.isArray(s.sats)
    ? s.sats.flatMap((x: unknown) => {
        const o = (x ?? {}) as Json;
        const prn = num(o.prn);
        if (prn === null) return [];
        return [{ sys: typeof o.sys === "string" ? o.sys : "", prn, snr: num(o.snr) }];
      })
    : [];
  return {
    enabled: s.enabled === true,
    running: s.running === true,
    fix,
    lat: num(s.lat),
    lon: num(s.lon),
    alt_m: num(s.alt_m),
    hdop: num(s.hdop),
    speed_kmh: num(s.speed_kmh),
    sats_used: num(s.sats_used),
    sats_view: num(s.sats_view),
    cn0_avg: num(s.cn0_avg),
    cn0_max: num(s.cn0_max),
    utc: num(s.utc),
    clock_offset_s: num(s.clock_offset_s),
    time_synced_at: num(s.time_synced_at),
    interference: { state: asInterference(inter.state) ?? "unknown", since: num(inter.since) },
    constellations,
    sats,
  };
}

function parseEvents(raw: unknown): GnssEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x: unknown) => {
    const e = (x ?? {}) as Json;
    const t = num(e.t);
    const state = asInterference(e.state);
    if (t === null || state === null) return [];
    return [
      {
        t,
        state,
        prev: asInterference(e.prev),
        sats_view: num(e.sats_view),
        cn0_avg: num(e.cn0_avg),
        baseline_cn0: num(e.baseline_cn0),
        duration_s: num(e.duration_s),
      },
    ];
  });
}

function parseHome(raw: unknown): GnssHome | null {
  const h = (raw ?? null) as Json | null;
  if (!h) return null;
  const lat = num(h.lat);
  const lon = num(h.lon);
  return lat === null || lon === null ? null : { lat, lon, source: h.source === "gps" ? "gps" : "map" };
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

export function useGnss() {
  const [state, setState] = useState<GnssState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const mounted = useRef(true);
  const visible = usePageVisible();

  const load = useCallback(async (): Promise<GnssState | null> => {
    try {
      const res = await authFetch(CGI);
      const json = (await res.json()) as Json;
      if (!json?.success) throw new Error(String(json?.detail || json?.error || "failed"));
      const next: GnssState = {
        config: parseConfig(json.config),
        status: parseStatus(json.status),
        events: parseEvents(json.events),
        home: parseHome(json.home),
        track_days: Array.isArray(json.track_days)
          ? json.track_days.filter((d): d is string => typeof d === "string").sort().reverse()
          : [],
        gnssconfig: typeof json.gnssconfig === "string" && json.gnssconfig ? json.gnssconfig : null,
      };
      if (mounted.current) {
        setState(next);
        setError(null);
      }
      return next;
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "failed");
      return null;
    } finally {
      if (mounted.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const enabled = state?.config.enabled === true;
  useEffect(() => {
    if (!enabled || !visible) return;
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [enabled, visible, load]);

  const post = useCallback(async (body: Record<string, unknown>): Promise<MutationResult> => {
    try {
      const res = await authFetch(CGI, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json: CgiReply = await res.json();
      if (json?.success) return { ok: true, error: null };
      return { ok: false, error: json?.error ?? "failed", detail: json?.detail ?? null };
    } catch {
      return { ok: false, error: "network" };
    }
  }, []);

  const withReload = useCallback(
    async (body: Record<string, unknown>): Promise<MutationResult> => {
      const res = await post(body);
      if (res.ok) await load();
      return res;
    },
    [post, load],
  );

  const save = useCallback(
    (c: GnssConfig) =>
      withReload({
        action: "save",
        time_sync: c.time_sync,
        jam_alerts: c.jam_alerts,
        track: c.track,
        geofence: { enabled: c.geofence.enabled, radius_m: c.geofence.radius_m },
      }),
    [withReload],
  );
  const setPower = useCallback((on: boolean) => withReload({ action: on ? "on" : "off" }), [withReload]);
  const setHome = useCallback(() => withReload({ action: "set_home" }), [withReload]);
  const clearTrack = useCallback((date: string) => withReload({ action: "clear_track", date }), [withReload]);

  const loadTrack = useCallback(async (date: string): Promise<GnssTrackPoint[] | null> => {
    try {
      const res = await authFetch(`${CGI}?track=${encodeURIComponent(date)}`);
      const json = (await res.json()) as Json;
      if (!json?.success || !Array.isArray(json.points)) return null;
      return json.points.flatMap((x: unknown) => {
        const p = (x ?? {}) as Json;
        const t = num(p.t);
        const lat = num(p.lat);
        const lon = num(p.lon);
        if (t === null || lat === null || lon === null) return [];
        return [
          {
            t,
            lat,
            lon,
            speed: num(p.speed),
            net: typeof p.net === "string" ? p.net : "",
            band: typeof p.band === "string" ? p.band : String(p.band ?? ""),
            rsrp: num(p.rsrp),
            sinr: num(p.sinr),
          },
        ];
      });
    } catch {
      return null;
    }
  }, []);

  return { state, error, isLoading, refresh: load, save, setPower, setHome, clearTrack, loadTrack };
}

export type UseGnss = ReturnType<typeof useGnss>;
