"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { authFetch } from "@/lib/auth-fetch";

// Carrier NAT test and the port held open through it. See docs/reference/cgnat.md.

const CGI = "/cgi-bin/quecmanager/network/cgnat.sh";

export interface CgnatConfig {
  enabled: boolean;
  proto: "tcp" | "udp";
  port: number;
  target_ip: string;
  target_port: number | null;
}

export interface CgnatTest {
  state: "running" | "done" | "error";
  step: "udp" | "tcp" | "filter" | "lifetime" | "";
  error?: string;
  public_ip: string;
  mapping_udp: "independent" | "dependent" | "unknown";
  mapping_tcp: "independent" | "dependent" | "unknown";
  port_kept: boolean;
  filtering: "open" | "address" | "port" | "unknown";
  lifetime_s: number;
  lifetime_limit_s: number;
  verdict: "public" | "maybe" | "unlikely" | "no" | "";
}

export interface CgnatHold {
  state: "starting" | "open" | "closed" | "unverified" | "impossible" | "retrying";
  public: string;
  accepted: number;
}

export interface CgnatState {
  available: boolean;
  passthrough: boolean;
  config: CgnatConfig;
  test: CgnatTest | null;
  testing: boolean;
  hold: CgnatHold | null;
  running: boolean;
}

export function useCgnat() {
  const [state, setState] = useState<CgnatState | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const json = await (await authFetch(CGI)).json();
      if (!json.success) throw new Error(json.error);
      if (alive.current) {
        setState(json as CgnatState);
        setFailed(false);
      }
    } catch {
      if (alive.current) setFailed(true);
    }
  }, []);

  const busy = state !== null && (state.testing || state.config.enabled);
  const testing = state?.testing === true;
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => void load(), testing ? 3000 : 10_000);
    return () => clearInterval(id);
  }, [busy, testing, load]);

  /** null on success, else an error code. */
  const post = useCallback(
    async (body: object): Promise<string | null> => {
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

  return { state, failed, post, reload: load };
}
