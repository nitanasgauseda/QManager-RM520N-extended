"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";

// Network diagnostics: one POST per test, one test at a time (the backend answers "busy" otherwise).
const CGI = "/cgi-bin/quecmanager/network/diagnostics.sh";

export type DiagTool = "ping" | "trace" | "dns" | "mtu";
export type DiagErrorCode = "invalid_host" | "failed" | "unsupported" | "busy" | "network";

export interface PingResult {
  host: string;
  sent: number;
  received: number;
  loss_pct: number;
  min_ms: number | null;
  avg_ms: number | null;
  max_ms: number | null;
}

export interface TraceHop {
  ttl: number;
  addr: string | null;
  ms: number | null;
}

export interface TraceResult {
  host: string;
  reached: boolean;
  hops: TraceHop[];
}

export interface DnsResult {
  name: string;
  server: string | null;
  addresses: string[];
}

export interface MtuResult {
  host: string;
  mtu: number | null;
}

interface ResultMap {
  ping: PingResult;
  trace: TraceResult;
  dns: DnsResult;
  mtu: MtuResult;
}

interface RequestMap {
  ping: { host: string; count: number };
  trace: { host: string; max_hops: number };
  dns: { name: string; server?: string };
  mtu: { host: string };
}

export type DiagOutcome<T extends DiagTool> =
  | { ok: true; data: ResultMap[T] }
  | { ok: false; error: DiagErrorCode };

const KNOWN: readonly DiagErrorCode[] = ["invalid_host", "failed", "unsupported", "busy"];

export function useNetworkDiagnostics() {
  const [running, setRunning] = useState<DiagTool | null>(null);
  const [results, setResults] = useState<Partial<ResultMap>>({});
  const [errors, setErrors] = useState<Partial<Record<DiagTool, DiagErrorCode>>>({});
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async <T extends DiagTool>(tool: T, body: RequestMap[T]): Promise<DiagOutcome<T>> => {
      if (busy.current) return { ok: false, error: "busy" };
      busy.current = true;
      setRunning(tool);
      let outcome: DiagOutcome<T>;
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: tool, ...body }),
        });
        const json = await res.json();
        if (json?.success) {
          outcome = { ok: true, data: json as ResultMap[T] };
        } else {
          const code = KNOWN.includes(json?.error) ? (json.error as DiagErrorCode) : "failed";
          outcome = { ok: false, error: code };
        }
      } catch {
        outcome = { ok: false, error: "network" };
      }
      busy.current = false;
      if (mounted.current) {
        setRunning(null);
        if (outcome.ok) {
          const data = outcome.data;
          setResults((prev) => ({ ...prev, [tool]: data }));
          setErrors((prev) => ({ ...prev, [tool]: undefined }));
        } else {
          const code = outcome.error;
          setErrors((prev) => ({ ...prev, [tool]: code }));
        }
      }
      return outcome;
    },
    [],
  );

  return { running, results, errors, run };
}
