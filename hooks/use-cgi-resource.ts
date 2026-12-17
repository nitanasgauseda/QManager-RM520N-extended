"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// One CGI: GET parsed into state, optional poll while `pollWhile` holds, POST actions returning MutationResult.

export interface CgiPostResult extends MutationResult {
  json: Record<string, unknown> | null;
}

export interface CgiResourceOptions<S> {
  /** Skip the GET on mount; the caller loads on demand through `refresh`. */
  lazy?: boolean;
  pollMs?: number;
  pollWhile?: (s: S) => boolean;
}

export function useCgiResource<S>(
  url: string,
  parse: (json: Record<string, unknown>) => S,
  opts: CgiResourceOptions<S> = {},
) {
  const { lazy = false, pollMs = 2_000, pollWhile } = opts;
  const [state, setState] = useState<S | null>(null);
  const [isLoading, setIsLoading] = useState(!lazy);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const mounted = useRef(true);
  const parseRef = useRef(parse);
  const pollRef = useRef(pollWhile);
  useEffect(() => {
    parseRef.current = parse;
    pollRef.current = pollWhile;
  });

  const load = useCallback(async (): Promise<S | null> => {
    if (mounted.current) setIsLoading(true);
    try {
      const res = await authFetch(url);
      const json = (await res.json()) as Record<string, unknown>;
      if (!json?.success) throw new Error(typeof json?.error === "string" ? json.error : "failed");
      const s = parseRef.current(json);
      if (mounted.current) {
        setState(s);
        setError(null);
      }
      return s;
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "failed");
      return null;
    } finally {
      if (mounted.current) setIsLoading(false);
    }
  }, [url]);

  useEffect(() => {
    mounted.current = true;
    if (!lazy) void load();
    return () => {
      mounted.current = false;
    };
  }, [load, lazy]);

  const polling = state !== null && pollRef.current ? pollRef.current(state) : false;
  useEffect(() => {
    if (!polling) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, pollMs);
    return () => window.clearInterval(id);
  }, [polling, pollMs, load]);

  const post = useCallback(
    async (kind: string, body: Record<string, unknown>, reload = true): Promise<CgiPostResult> => {
      setBusy(kind);
      try {
        const res = await authFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await res.json()) as Record<string, unknown>;
        if (reload) await load();
        if (json?.success) return { ok: true, error: null, json };
        return {
          ok: false,
          error: typeof json?.error === "string" ? json.error : "failed",
          detail: typeof json?.detail === "string" ? json.detail : null,
          json,
        };
      } catch {
        return { ok: false, error: "failed", json: null };
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [url, load],
  );

  return { state, isLoading, error, busy, refresh: load, post };
}

// Defensive readers for CGI JSON.
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
export const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
export const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((e): e is Record<string, unknown> => !!e && typeof e === "object") : [];
