"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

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

export type TlsVerdict = "ok" | "untrusted" | "changed" | "error";
export interface TlsHost {
  host: string;
  verdict: TlsVerdict;
  issuer: string;
}
export interface TlsTest {
  status: "ok" | "no_openssl";
  hosts: TlsHost[];
}

export interface AuditSchedule {
  enabled: boolean;
  /** 0-6, Sunday first. */
  day: number;
  hour: number;
}

/** One weekly run: each test reduced to a compact verdict string. */
export interface AuditHistoryEntry {
  t: number;
  results: Partial<Record<AuditTest, string>>;
}
export const AUDIT_TESTS = ["header", "dns", "content", "ports", "tls", "exposure"] as const;
export type AuditTest = (typeof AUDIT_TESTS)[number];

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);
const TLS_VERDICTS = new Set<string>(["ok", "untrusted", "changed", "error"]);

function parseTls(json: Record<string, unknown>): TlsTest {
  if (json.status === "no_openssl") return { status: "no_openssl", hosts: [] };
  const hosts = Array.isArray(json.hosts) ? json.hosts : [];
  return {
    status: "ok",
    hosts: hosts.flatMap((h) => {
      if (!h || typeof h !== "object") return [];
      const o = h as Record<string, unknown>;
      if (typeof o.host !== "string") return [];
      const verdict = (typeof o.verdict === "string" && TLS_VERDICTS.has(o.verdict) ? o.verdict : "error") as TlsVerdict;
      const issuer = [o.issuer_o, o.issuer_cn].find((x): x is string => typeof x === "string" && x !== "") ?? "";
      return [{ host: o.host, verdict, issuer }];
    }),
  };
}

// A history verdict may arrive as a string or as an object carrying one.
function verdictOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "found" : "clean";
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["v", "verdict", "result", "status"]) if (typeof o[k] === "string") return o[k] as string;
  }
  return null;
}

function parseHistory(v: unknown): AuditHistoryEntry[] {
  if (!Array.isArray(v)) return [];
  return v
    .flatMap((e) => {
      if (!e || typeof e !== "object") return [];
      const o = e as Record<string, unknown>;
      if (typeof o.t !== "number") return [];
      const r = (o.results ?? {}) as Record<string, unknown>;
      const results: Partial<Record<AuditTest, string>> = {};
      for (const k of AUDIT_TESTS) {
        const vv = verdictOf(r[k]);
        if (vv !== null) results[k] = vv;
      }
      return [{ t: o.t, results }];
    })
    .sort((a, b) => b.t - a.t)
    .slice(0, 12);
}

function parseSchedule(v: unknown): AuditSchedule | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return { enabled: o.enabled === true, day: n(o.day, 0), hour: n(o.hour, 4) };
}

export function useOperatorAudit() {
  const [sim, setSim] = useState<SimAudit | null>(null);
  const [failed, setFailed] = useState(false);
  const [test, setTest] = useState<HeaderTest | null>(null);
  const [testing, setTesting] = useState(false);
  const [dns, setDns] = useState<DnsTest | null>(null);
  const [content, setContent] = useState<ContentTest | null>(null);
  const [ports, setPorts] = useState<PortsTest | null>(null);
  const [running, setRunning] = useState<ReadonlySet<PathTestAction | "tls_test">>(new Set());
  const [tls, setTls] = useState<TlsTest | null>(null);
  const [schedule, setSchedule] = useState<AuditSchedule | null>(null);
  const [history, setHistory] = useState<AuditHistoryEntry[] | null>(null);
  const [auditRunning, setAuditRunning] = useState(false);
  const [auditStep, setAuditStep] = useState<{ step: number; total: number } | null>(null);
  const [busy, setBusy] = useState<"schedule" | "run_all" | null>(null);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!mounted.current) return;
      if (!json?.success) throw new Error("failed");
      setSchedule(parseSchedule(json.schedule) ?? { enabled: false, day: 0, hour: 4 });
      setHistory(parseHistory(json.history));
      const run = json.running === true;
      setAuditRunning(run);
      const p = json.progress;
      setAuditStep(
        run && p && typeof p.step === "number" && typeof p.total === "number" ? { step: p.step, total: p.total } : null,
      );
      if (!json.sim) throw new Error("failed");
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

  const runTlsTest = useCallback(async (): Promise<{ ok: true; tls: TlsTest } | { ok: false; code: string }> => {
    setRunning((s) => new Set(s).add("tls_test"));
    try {
      const res = await authFetch(CGI, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "tls_test" }),
      });
      const json = await res.json();
      if (!json?.success && json?.status !== "no_openssl") return { ok: false, code: json?.error ?? "failed" };
      const r = parseTls(json);
      if (mounted.current) setTls(r);
      return { ok: true, tls: r };
    } catch {
      return { ok: false, code: "failed" };
    } finally {
      if (mounted.current)
        setRunning((s) => {
          const n = new Set(s);
          n.delete("tls_test");
          return n;
        });
    }
  }, []);

  const post = useCallback(
    async (kind: "schedule" | "run_all", body: Record<string, unknown>): Promise<MutationResult> => {
      setBusy(kind);
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        await load();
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

  const saveSchedule = useCallback(
    (s: AuditSchedule) => post("schedule", { action: "schedule_save", enabled: s.enabled, day: s.day, hour: s.hour }),
    [post],
  );
  const runAll = useCallback(() => post("run_all", { action: "run_all" }), [post]);

  // A launched audit writes its history line when done; re-read while it runs.
  useEffect(() => {
    if (!auditRunning) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 5_000);
    return () => window.clearInterval(id);
  }, [auditRunning, load]);

  return {
    sim,
    failed,
    test,
    testing,
    runHeaderTest,
    dns,
    content,
    ports,
    running,
    runPathTest,
    tls,
    runTlsTest,
    schedule,
    history,
    auditRunning,
    auditStep,
    busy,
    saveSchedule,
    runAll,
    refresh: load,
  };
}
