"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// TR-069 / remote-management block: DROP CWMP/ACS ports on rmnet+, read live from the kernel.
// GET  → { success, enabled, ports, supported:{v6}, live:{in_hits, out_hits, rules_present}, client_running }
// POST → { enabled, ports } → apply then persist.
const CGI = "/cgi-bin/quecmanager/network/tr069_block.sh";

/** The default management ports the block covers; the UI seeds its editor with these. */
export const TR069_DEFAULT_PORTS = [7547, 9090, 8089, 30005] as const;
export const TR069_MAX_PORTS = 8;

export interface Tr069BlockData {
  enabled: boolean;
  ports: number[];
  supported: { v6: boolean };
  live: {
    /** Packets dropped on the INPUT chain since the rule was added. */
    inHits: number;
    /** Packets dropped on the OUTPUT chain. */
    outHits: number;
    rulesPresent: boolean;
  };
  /** An on-device TR-069/CWMP client was seen running (informational only). */
  clientRunning: boolean;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

function ports(v: unknown): number[] {
  if (!Array.isArray(v)) return [...TR069_DEFAULT_PORTS];
  const out = v.filter((p): p is number => typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= 65535);
  return out.slice(0, TR069_MAX_PORTS);
}

function parse(json: Record<string, unknown>): Tr069BlockData {
  const sup = rec(json.supported);
  const live = rec(json.live);
  return {
    enabled: json.enabled === true,
    ports: ports(json.ports),
    supported: { v6: sup.v6 === true },
    live: {
      inHits: num(live.in_hits),
      outHits: num(live.out_hits),
      rulesPresent: live.rules_present === true,
    },
    clientRunning: json.client_running === true,
  };
}

export function useTr069Block() {
  const [data, setData] = useState<Tr069BlockData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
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
    void load();
  }, [load]);

  const save = useCallback(
    async (enabled: boolean, nextPorts: number[]): Promise<MutationResult> => {
      setIsSaving(true);
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled, ports: nextPorts }),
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
        if (mounted.current) setIsSaving(false);
      }
    },
    [load],
  );

  return { data, isLoading, failed, isSaving, refresh: load, save };
}
