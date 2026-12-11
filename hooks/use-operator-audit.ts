"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";

// What the SIM lets the operator do, and whether the operator edits plain HTTP. Runs only when asked.
const CGI = "/cgi-bin/quecmanager/system/operator_audit.sh";

export interface SimAudit {
  readable: boolean;
  /** The SIM accepts commands sent to it by SMS. */
  sms_download?: boolean;
  cb_download?: boolean;
  call_control?: boolean;
  sms_control?: boolean;
  /** The SIM carries standalone-5G data. */
  sa_ready?: boolean;
  /** The subscriber number is encrypted on a standalone 5G network. */
  id_privacy?: boolean;
  id_privacy_in_sim?: boolean;
}

export type HeaderVerdict = "clean" | "identity" | "proxy" | "modified" | "unexpected";
export interface HeaderTest {
  result: HeaderVerdict;
  /** Names of the added headers; values never leave the modem. */
  headers: string[];
}
export type HeaderTestResult = { ok: true; test: HeaderTest } | { ok: false; code: string };

export interface DnsTest {
  /** Queries meant for another DNS server were answered on the way. */
  intercepted: boolean;
  /** Names that do not exist resolved to an address. */
  nx_redirect: boolean;
}
export interface ContentTest {
  /** The unencrypted copy of a page differed from the encrypted one. */
  changed: boolean;
}
export interface PortsTest {
  tested: number[];
  blocked: number[];
}
export type PathTestAction = "dns_test" | "content_test" | "ports_test";
export type PathTestResult = { ok: true } | { ok: false; code: string };

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);

export function useOperatorAudit() {
  const [sim, setSim] = useState<SimAudit | null>(null);
  const [failed, setFailed] = useState(false);
  const [test, setTest] = useState<HeaderTest | null>(null);
  const [testing, setTesting] = useState(false);
  const [dns, setDns] = useState<DnsTest | null>(null);
  const [content, setContent] = useState<ContentTest | null>(null);
  const [ports, setPorts] = useState<PortsTest | null>(null);
  const [running, setRunning] = useState<ReadonlySet<PathTestAction>>(new Set());
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!mounted.current) return;
      if (!json?.success || !json.sim) throw new Error("failed");
      setSim(json.sim as SimAudit);
      setFailed(false);
    } catch {
      if (mounted.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const runHeaderTest = useCallback(async (): Promise<HeaderTestResult> => {
    setTesting(true);
    try {
      const res = await authFetch(CGI, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "header_test" }),
      });
      const json = await res.json();
      if (!json?.success) return { ok: false, code: json?.error ?? "failed" };
      const t: HeaderTest = { result: json.result, headers: Array.isArray(json.headers) ? json.headers : [] };
      if (mounted.current) setTest(t);
      return { ok: true, test: t };
    } catch {
      return { ok: false, code: "failed" };
    } finally {
      if (mounted.current) setTesting(false);
    }
  }, []);

  // Each path test runs on its own; several can run at once.
  const runPathTest = useCallback(async (action: PathTestAction): Promise<PathTestResult> => {
    setRunning((s) => new Set(s).add(action));
    try {
      const res = await authFetch(CGI, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!json?.success) return { ok: false, code: json?.error ?? "failed" };
      if (!mounted.current) return { ok: true };
      if (action === "dns_test") setDns({ intercepted: json.intercepted === true, nx_redirect: json.nx_redirect === true });
      else if (action === "content_test") setContent({ changed: json.changed === true });
      else setPorts({ tested: nums(json.tested), blocked: nums(json.blocked) });
      return { ok: true };
    } catch {
      return { ok: false, code: "failed" };
    } finally {
      if (mounted.current)
        setRunning((s) => {
          const n = new Set(s);
          n.delete(action);
          return n;
        });
    }
  }, []);

  return { sim, failed, test, testing, runHeaderTest, dns, content, ports, running, runPathTest };
}
