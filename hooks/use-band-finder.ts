"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// Band finder: schedule config, live progress and the last result; polls every 3 s only while a run is live.
// The tower finder answers with the same shape from its own endpoint.
export type FinderKind = "band" | "tower";
const CGI: Record<FinderKind, string> = {
  band: "/cgi-bin/quecmanager/bands/finder.sh",
  tower: "/cgi-bin/quecmanager/tower/finder.sh",
};
const POLL_MS = 3_000;
/** After Run now, keep polling this long for the worker to appear. */
const START_GRACE_MS = 15_000;

export interface BandFinderConfig {
  enabled: boolean;
  apply_best: boolean;
  /** 0 = Sunday … 6 = Saturday, 7 = every day. */
  day: number;
  hour: number;
}

export interface BandFinderLocks {
  lte_band: string;
  nsa_nr5g_band: string;
  nr5g_band: string;
}

export interface BandFinderCandidate {
  label: string;
  /** Band finder only. */
  locks?: BandFinderLocks;
  /** Tower finder only. */
  cell?: { earfcn: number | null; pci: number | null; rsrp: number | null };
  dl_mbps: number | null;
  ul_mbps: number | null;
  ping_ms: number | null;
  bands: string;
  status: "ok" | "failed";
}

export type BandFinderRunStatus = "done" | "skipped" | "failed" | "stopped";

export interface BandFinderLast {
  started: number;
  finished: number | null;
  status: BandFinderRunStatus;
  reason: string;
  applied: boolean;
  winner: number | null;
  candidates: BandFinderCandidate[];
}

export interface BandFinderProgress {
  step: number;
  total: number;
  label: string;
}

export interface BandFinderState {
  config: BandFinderConfig;
  running: boolean;
  progress: BandFinderProgress | null;
  last: BandFinderLast | null;
  next_run: number | null;
}

type CgiReply = { success?: boolean; error?: string; detail?: string };

export function useBandFinder(kind: FinderKind = "band") {
  const cgi = CGI[kind];
  const [state, setState] = useState<BandFinderState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [graceUntil, setGraceUntil] = useState(0);
  const mounted = useRef(true);

  const load = useCallback(async (): Promise<BandFinderState | null> => {
    try {
      const res = await authFetch(cgi);
      const json = await res.json();
      if (!json?.success) throw new Error(json?.detail || json?.error || "failed");
      const next: BandFinderState = {
        config: json.config,
        running: json.running === true,
        progress: json.progress ?? null,
        last: json.last ?? null,
        next_run: json.next_run ?? null,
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
  }, [cgi]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const running = state?.running === true;
  const inGrace = graceUntil > 0;
  useEffect(() => {
    if (!running && !inGrace) return;
    const id = setInterval(() => {
      void load().then((s) => {
        if (s?.running || Date.now() > graceUntil) setGraceUntil(0);
      });
    }, POLL_MS);
    return () => clearInterval(id);
  }, [running, inGrace, graceUntil, load]);

  const post = useCallback(
    async (body: Record<string, unknown>): Promise<MutationResult> => {
      try {
        const res = await authFetch(cgi, {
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
    },
    [cgi],
  );

  const save = useCallback(
    async (config: BandFinderConfig): Promise<MutationResult> => {
      const res = await post({ action: "save", ...config });
      if (res.ok) await load();
      return res;
    },
    [post, load],
  );

  const run = useCallback(async (): Promise<MutationResult> => {
    const res = await post({ action: "run" });
    if (res.ok) {
      setGraceUntil(Date.now() + START_GRACE_MS);
      await load();
    }
    return res;
  }, [post, load]);

  const stop = useCallback(async (): Promise<MutationResult> => {
    const res = await post({ action: "stop" });
    if (res.ok) await load();
    return res;
  }, [post, load]);

  return { state, error, isLoading, starting: inGrace && !running, refresh: load, save, run, stop };
}
