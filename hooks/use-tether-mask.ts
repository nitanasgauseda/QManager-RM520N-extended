"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { authFetch } from "@/lib/auth-fetch";
import { resolveErrorMessage } from "@/lib/i18n/resolve-error";
import type { MutationResult } from "@/types/mutation-result";

// Tethering fingerprint masking: TCP timestamp strip and MSS clamp on rmnet+, read live from the kernel.
const CGI = "/cgi-bin/quecmanager/network/tether_mask.sh";
const K = "ttlMtu.mask";

export interface TetherMaskData {
  /** Live state of the timestamp strip rule. */
  tcpTs: boolean;
  /** Live MSS clamp; 0 = off. */
  mss: number;
  supported: { tcpTs: boolean; mss: boolean };
  /** Packets that hit each rule since it was added; null when the rule is absent. */
  counters: { tcpTs: number | null; mss: number | null; ttl: number | null };
  passthrough: boolean;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

// Packets through one rule in one family; null when the rule is absent there.
function packets(fam: unknown, rule: string): number | null {
  const r = rec(rec(fam)[rule]);
  return typeof r.rules === "number" && r.rules > 0 && typeof r.packets === "number" ? r.packets : null;
}

// v4 + v6 for one rule; null only when neither family carries it.
function counter(live: Record<string, unknown>, v4Rule: string, v6Rule = v4Rule): number | null {
  const a = packets(live.v4, v4Rule);
  const b = packets(live.v6, v6Rule);
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
}

function parse(json: Record<string, unknown>): TetherMaskData {
  const sup = rec(json.supported);
  const live = rec(json.live);
  return {
    tcpTs: json.tcp_ts === true,
    mss: typeof json.mss === "number" ? json.mss : 0,
    supported: { tcpTs: sup.tcp_ts === true, mss: sup.mss === true },
    counters: { tcpTs: counter(live, "tcp_ts"), mss: counter(live, "mss"), ttl: counter(live, "ttl", "hl") },
    passthrough: json.passthrough === true,
  };
}

export function useTetherMask() {
  const { t } = useTranslation("common");
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const [data, setData] = useState<TetherMaskData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchMask = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!mounted.current) return;
      if (!json?.success) throw new Error("failed");
      setData(parse(json));
    } catch {
      // A failed read leaves the rows unread; the TTL rows beside them keep working.
      if (mounted.current && !silent) setData(null);
    } finally {
      if (mounted.current && !silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMask();
  }, [fetchMask]);

  const saveMask = useCallback(
    async (tcpTs: boolean, mss: number): Promise<MutationResult> => {
      setIsSaving(true);
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tcp_ts: tcpTs, mss }),
        });
        const json = await res.json();
        if (!mounted.current) return { ok: false, error: null };
        await fetchMask(true);
        if (json?.success) return { ok: true, error: null };
        const tr = tRef.current;
        const code = typeof json?.error === "string" ? json.error : null;
        // "persist_failed" here means live but not saved, as for TTL; unsupported has its own sentence.
        const message =
          code === "unsupported_tcp_ts" || code === "unsupported_mss"
            ? tr(`${K}.unsupported`)
            : resolveErrorMessage(tr, code === "persist_failed" ? "ttl_persist_failed" : code, json?.detail, tr(`${K}.toast_error`));
        return { ok: false, error: message, detail: json?.detail ?? null };
      } catch {
        return { ok: false, error: mounted.current ? tRef.current(`${K}.toast_error`) : null };
      } finally {
        if (mounted.current) setIsSaving(false);
      }
    },
    [fetchMask],
  );

  return { data, isLoading, isSaving, saveMask, refresh: fetchMask };
}
