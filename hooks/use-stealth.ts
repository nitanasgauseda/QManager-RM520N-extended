"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// Stealth: cut cellular data for everyone (RF off or deregister). Operational, not a persisted toggle.
// The local link to the modem stays up, so QManager can restore the connection.
// GET  → { success, active, mode, since, can_restore }
// POST → { action:"on", mode:"rf_off"|"deregister" } | { action:"off" }
const CGI = "/cgi-bin/quecmanager/cellular/stealth.sh";
const POLL_MS = 3_000;

export type StealthMode = "rf_off" | "deregister";

export interface StealthState {
  active: boolean;
  mode: StealthMode;
  /** Epoch seconds the radio was turned off; null when inactive. */
  since: number | null;
  /** The saved prior state can be restored by `off`. */
  canRestore: boolean;
}

export type StealthBusy = "on" | "off" | null;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function parse(json: Record<string, unknown>): StealthState {
  return {
    active: json.active === true,
    mode: json.mode === "deregister" ? "deregister" : "rf_off",
    since: num(json.since),
    canRestore: json.can_restore === true,
  };
}

export function useStealth() {
  const [state, setState] = useState<StealthState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<StealthBusy>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async (silent = false): Promise<boolean> => {
    if (!silent) setIsLoading(true);
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!mounted.current) return true;
      if (!json?.success) throw new Error("failed");
      setState(parse(json));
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
    void load();
  }, [load]);

  // While active, poll so "Radio off since …" and the restore button stay current.
  const active = state?.active === true;
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [active, load]);

  const turnOn = useCallback(
    async (mode: StealthMode): Promise<MutationResult> => {
      setBusy("on");
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "on", mode }),
        });
        const json = await res.json();
        if (!mounted.current) return { ok: false, error: null };
        await load(true);
        return json?.success
          ? { ok: true, error: null }
          : { ok: false, error: typeof json?.error === "string" ? json.error : "failed", detail: json?.detail ?? null };
      } catch {
        return { ok: false, error: "failed" };
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [load],
  );

  const turnOff = useCallback(async (): Promise<MutationResult> => {
    setBusy("off");
    try {
      const res = await authFetch(CGI, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "off" }),
      });
      const json = await res.json();
      if (!mounted.current) return { ok: false, error: null };
      await load(true);
      return json?.success
        ? { ok: true, error: null }
        : { ok: false, error: typeof json?.error === "string" ? json.error : "failed", detail: json?.detail ?? null };
    } catch {
      return { ok: false, error: "failed" };
    } finally {
      if (mounted.current) setBusy(null);
    }
  }, [load]);

  return { state, isLoading, failed, busy, refresh: load, turnOn, turnOff };
}
