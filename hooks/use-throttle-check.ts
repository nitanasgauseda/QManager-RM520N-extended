"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import { radioEstimate, type ThrottleEntry, type ThrottleRun } from "@/lib/throttle-check";
import { lanSpeed, neutralRun, timedDownload, videoTargets, type TimedRun } from "@/lib/throttle-measure";

// Throttling check: this page measures, the CGI refuses while the line is in use and keeps the results.
const CGI = "/cgi-bin/quecmanager/network/throttle_check.sh";
const LINK = "/cgi-bin/quecmanager/cellular/link_check.sh";
const GAP_MS = 400;
/** Neutral and video in turn, starting and ending neutral, so every video run has a neutral neighbour on each side. */
const PLAN = ["n", "v", "n", "v", "n", "v", "n"] as const;

/** Codes with a sentence of their own under netDiagnostics.throttle.errors. */
const KNOWN = [
  "speedtest", "bypass_test", "band_finder", "tower_finder", "ip_rotate", "update", "profile_apply",
  "already_running", "not_running", "disturbed", "hidden", "network", "failed",
] as const;
export type ThrottleError = (typeof KNOWN)[number];
const asError = (code: unknown): ThrottleError => KNOWN.find((k) => k === code) ?? "failed";

export interface ThrottleProgress {
  phase: "prepare" | "neutral" | "video" | "save";
  step: number;
  total: number;
  /** Latest figure of each kind, so the page shows something while it runs. */
  neutral: number | null;
  video: number | null;
}

/** `stopped` is the user's own choice, so it is neither a success nor an error. */
export type ThrottleOutcome = { ok: true; entry: ThrottleEntry } | { ok: false; error: ThrottleError | "stopped" };

interface LinkReply {
  success?: boolean;
  carriers?: { band: string; bw_mhz: number | null; sinr: number | null }[];
  settings?: { ambr_dl_kbps: number | null };
}

class RunError extends Error {
  constructor(readonly code: ThrottleError | "stopped") {
    super(code);
  }
}

async function post(body: Record<string, unknown>, keepalive = false) {
  let res: Response;
  try {
    res = await authFetch(CGI, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive,
    });
  } catch {
    throw new RunError("network");
  }
  const json = await res.json().catch(() => null);
  if (!json?.success) throw new RunError(asError(json?.error));
  return json;
}

const readLink = async (full: boolean): Promise<LinkReply | null> => {
  try {
    const json = await (await authFetch(full ? `${LINK}?full=1` : LINK)).json();
    return json?.success ? json : null;
  } catch {
    return null;
  }
};

export function useThrottleCheck() {
  const [history, setHistory] = useState<ThrottleEntry[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [progress, setProgress] = useState<ThrottleProgress | null>(null);
  const live = useRef<{ stop: AbortController; why: ThrottleError | "stopped" } | null>(null);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const json = await (await authFetch(CGI)).json();
      if (!json?.success) throw new Error("failed");
      if (!mounted.current) return;
      setHistory(Array.isArray(json.history) ? json.history : []);
      setLoadFailed(false);
    } catch {
      if (mounted.current) setLoadFailed(true);
    }
  }, []);

  const abort = useCallback((why: ThrottleError | "stopped") => {
    if (!live.current) return;
    live.current.why = why;
    live.current.stop.abort();
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    // A phone pauses downloads in a hidden page, which would read as a slow line.
    const onHide = () => document.hidden && abort("hidden");
    document.addEventListener("visibilitychange", onHide);
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", onHide);
      abort("stopped");
    };
  }, [load, abort]);

  const run = useCallback(async (): Promise<ThrottleOutcome> => {
    if (live.current) return { ok: false, error: "already_running" };
    const me = { stop: new AbortController(), why: "stopped" as ThrottleError | "stopped" };
    live.current = me;
    const signal = me.stop.signal;
    const check = () => {
      if (signal.aborted) throw new RunError(me.why);
    };
    const show = (p: ThrottleProgress) => mounted.current && setProgress(p);
    const shown = { neutral: null as number | null, video: null as number | null };
    let id: string | null = null;

    try {
      show({ phase: "prepare", step: 0, total: PLAN.length, ...shown });
      const started = await post({ action: "start" });
      id = started.id as string;
      check();
      const targets = videoTargets(started.targets);
      const plan = targets.length ? PLAN : PLAN.filter((s) => s === "n");
      const settings = await readLink(true);
      check();
      const lan = await lanSpeed(signal);
      check();

      const runs: ThrottleRun[] = [];
      let radio: number | null = null;
      for (const [i, s] of plan.entries()) {
        show({ phase: s === "n" ? "neutral" : "video", step: i + 1, total: plan.length, ...shown });
        const once = (): Promise<TimedRun> => (s === "n" ? neutralRun(signal) : timedDownload(targets, signal));
        // Read the carriers once under load: idle ones are switched off and would be missed.
        const link = i === 2 ? readLink(false) : null;
        let r = await once();
        check();
        if (r.mbps === null && r.bytes < 5_000_000) {
          const again = await once();
          r = { mbps: again.mbps, bytes: r.bytes + again.bytes };
        }
        check();
        if (link) radio = radioEstimate((await link)?.carriers ?? []);
        runs.push({ s, ...r });
        if (r.mbps !== null) shown[s === "n" ? "neutral" : "video"] = r.mbps;
        await new Promise((done) => setTimeout(done, GAP_MS));
        check();
      }

      show({ phase: "save", step: plan.length, total: plan.length, ...shown });
      const ambr = settings?.settings?.ambr_dl_kbps ?? 0;
      const saved = await post({
        action: "save",
        id,
        runs,
        lan_mbps: lan,
        ambr_mbps: ambr > 0 && ambr < 19_000_000 ? ambr / 1000 : null,
        radio_mbps: radio,
      });
      id = null;
      const entry = saved.entry as ThrottleEntry;
      if (mounted.current) setHistory((h) => [entry, ...(h ?? [])].slice(0, 10));
      return { ok: true, entry };
    } catch (e) {
      // Free the line at once for the next try; an abandoned run expires by itself.
      if (id) void post({ action: "cancel", id }, true).catch(() => {});
      return { ok: false, error: e instanceof RunError ? e.code : "failed" };
    } finally {
      live.current = null;
      if (mounted.current) setProgress(null);
    }
  }, []);

  const stop = useCallback(() => abort("stopped"), [abort]);
  return { history, loadFailed, progress, reload: load, run, stop };
}
