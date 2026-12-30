"use client";

import { useCallback, useEffect, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { RadioAnswers, RadioRange, RadioView } from "@/types/radio-events";

const CGI = "/cgi-bin/quecmanager/monitoring/radio_events.sh";

interface Options {
  range?: RadioRange;
  cell?: string | null;
  id?: string | null;
  limit?: number;
  offset?: number;
  /** false: nothing is asked. Set it once the panel that shows the answer is open. */
  enabled?: boolean;
}

/**
 * One view of monitoring/radio_events.sh, asked once per set of options and on `refresh`; it does not poll. `data` always
 * belongs to the current options. `error` covers a missing endpoint too, so the caller hides its panel and the page stays.
 */
export function useRadioEvents<V extends RadioView>(view: V, opts: Options = {}) {
  const { range = "7d", cell, id, limit, offset, enabled = true } = opts;
  const q = new URLSearchParams({ view, range });
  if (cell) q.set("cell", cell);
  if (id) q.set("id", id);
  if (limit) q.set("limit", String(limit));
  if (offset) q.set("offset", String(offset));
  const url = `${CGI}?${q.toString()}`;

  const [answer, setAnswer] = useState<{ url: string; data: RadioAnswers[V] | null; error: string | null } | null>(null);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    void (async () => {
      try {
        const res = await authFetch(url);
        const json = await res.json();
        if (json?.success !== true || !Array.isArray(json.rows)) throw new Error(typeof json?.error === "string" ? json.error : "failed");
        if (!gone) setAnswer({ url, data: json as RadioAnswers[V], error: null });
      } catch (e) {
        if (!gone) setAnswer({ url, data: null, error: e instanceof Error ? e.message : "failed" });
      }
    })();
    return () => {
      gone = true;
    };
  }, [url, enabled, turn]);

  const current = answer?.url === url ? answer : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    isLoading: enabled && current === null,
    refresh: useCallback(() => setTurn((n) => n + 1), []),
  };
}
