"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";

// "Keep this change?" protection: the modem puts APN, band locks and IP Passthrough back unless the
// change is confirmed in time. State lives on the modem; see docs/reference/safe-change.md.
const CGI = "/cgi-bin/quecmanager/system/safe_change.sh";
const POLL_MS = 5_000;
const ARMED = "qm-safe-change-armed";
const RESTORED = "qm-safe-change-restored";

export type SafeChangeKind = "lte_band" | "nsa_nr5g_band" | "nr5g_band" | "apn" | "ippt";

export interface SafeChangeState {
  enabled: boolean;
  pending: boolean;
  reverting: boolean;
  /** Seconds left when this was read. */
  remaining: number;
  window: number;
  kinds: SafeChangeKind[];
  last: { result: "reverted" | "failed" | "superseded"; restored: SafeChangeKind[]; failed: SafeChangeKind[] } | null;
}

/** Call after a save the modem protects, so the banner appears at once. */
export function notifySafeChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ARMED));
}

/** Re-read a page's settings after the modem has put the old ones back. */
export function useOnSafeChangeRestored(refresh: () => void) {
  const ref = useRef(refresh);
  useEffect(() => {
    ref.current = refresh;
  });
  useEffect(() => {
    const run = () => ref.current();
    window.addEventListener(RESTORED, run);
    return () => window.removeEventListener(RESTORED, run);
  }, []);
}

const list = (v: unknown): SafeChangeKind[] => (Array.isArray(v) ? (v as SafeChangeKind[]) : []);

export function useSafeChange() {
  const [state, setState] = useState<SafeChangeState | null>(null);
  const mounted = useRef(true);
  const wasPending = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(CGI);
      const j = await res.json();
      if (!mounted.current || !j?.success) return;
      const last = j.last && typeof j.last === "object" ? j.last : null;
      if (wasPending.current && !j.pending && last) window.dispatchEvent(new Event(RESTORED));
      wasPending.current = j.pending === true;
      setState({
        enabled: j.enabled === true,
        pending: j.pending === true,
        reverting: j.state === "reverting",
        remaining: typeof j.remaining === "number" ? j.remaining : 0,
        window: typeof j.window === "number" ? j.window : 0,
        kinds: list(j.kinds),
        last: last ? { result: last.result, restored: list(last.restored), failed: list(last.failed) } : null,
      });
    } catch {
      // The link may be down on purpose while an APN change runs; the next poll reads again.
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const first = setTimeout(() => void load(), 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const onArmed = () => void load();
    window.addEventListener(ARMED, onArmed);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      mounted.current = false;
      clearTimeout(first);
      window.removeEventListener(ARMED, onArmed);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const pending = state?.pending === true;
  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [pending, load]);

  const act = useCallback(
    async (body: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const j = await res.json();
        // A confirmed change is not a restored one.
        if (j?.success && body.action === "confirm") wasPending.current = false;
        await load();
        return j?.success ? { ok: true } : { ok: false, error: j?.error };
      } catch {
        return { ok: false };
      }
    },
    [load],
  );

  return { state, refresh: load, act };
}
