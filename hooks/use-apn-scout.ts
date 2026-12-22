"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { authFetch } from "@/lib/auth-fetch";

// Tries other APNs beside the running connection. See docs/reference/apn-scout.md.

const CGI = "/cgi-bin/quecmanager/cellular/apn_scout.sh";

export interface ApnScoutResult {
  apn: string;
  ok: boolean;
  ipv4: string | null;
  kind: "public" | "cgnat" | "private" | null;
  ipv6: string | null;
  mtu: number | null;
  /** The network's own reason text. */
  reason: string | null;
}

export interface ApnScoutRun {
  state: "running" | "done" | "error";
  error: string | null;
  current: string | null;
  apns: string[];
  results: ApnScoutResult[];
}

export function useApnScout() {
  const [run, setRun] = useState<ApnScoutRun | null>(null);
  const [running, setRunning] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const json = await (await authFetch(CGI)).json();
      if (json.success && alive.current) {
        setRun(json.run as ApnScoutRun | null);
        setRunning(json.running === true);
      }
    } catch {
      // Kept as it was: a lost poll is not a lost run.
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => void load(), 2500);
    return () => clearInterval(id);
  }, [running, load]);

  /** null on success, else an error code. */
  const post = useCallback(
    async (body: { action: "start"; apns: string[] } | { action: "stop" }): Promise<string | null> => {
      let error: string | null = "failed";
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        error = json.success ? null : (json.error ?? "failed");
      } catch {
        // "failed" stands
      }
      await load();
      return error;
    },
    [load],
  );

  return { run, running, post };
}
