"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";

// Dynamic DNS and the HTTPS certificate; polls every 3 s while a certificate is being issued.
const CGI = "/cgi-bin/quecmanager/network/remote_access.sh";
const ISSUING_POLL_MS = 3_000;

export type DdnsProvider = "duckdns" | "dynu" | "custom";
export type DdnsAddress = "public" | "lan";

export interface RemoteAccessState {
  ddns: {
    enabled: boolean;
    provider: DdnsProvider;
    domain: string;
    token_set: boolean;
    /** Absent on a backend that predates the field. */
    address?: DdnsAddress;
    last_update: number | null;
    last_ip: string | null;
    last_result: "ok" | "error" | null;
  };
  cert: {
    kind: "self" | "acme";
    domain: string | null;
    expires: number | null;
    issuing: boolean;
    last_error: string | null;
  };
  public: { ipv4: string | null; cgnat: boolean | null };
}

export interface DdnsSave {
  enabled: boolean;
  provider: DdnsProvider;
  address: DdnsAddress;
  domain: string;
  /** Only when the user typed a new one; omitted keeps the stored token. */
  token?: string;
}

export interface RemoteResult {
  ok: boolean;
  /** The backend's error code, or "network" when the request itself failed. */
  error: string | null;
}

async function post(body: Record<string, unknown>): Promise<{ success?: boolean; error?: string; result?: string }> {
  const res = await authFetch(CGI, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

export function useRemoteAccess() {
  const [state, setState] = useState<RemoteAccessState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const mounted = useRef(true);
  // While a certificate is issued the web server restarts with the new certificate, which the browser
  // refuses on this address; repeated failures then mean "installed, open the new name".
  const [switched, setSwitched] = useState(false);
  const issuingRef = useRef(false);
  const failures = useRef(0);

  const load = useCallback(async (): Promise<RemoteAccessState | null> => {
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!json?.success) throw new Error(json?.error ?? "failed");
      const next: RemoteAccessState = { ddns: json.ddns, cert: json.cert, public: json.public };
      failures.current = 0;
      if (mounted.current) {
        setState(next);
        setError(null);
      }
      return next;
    } catch (e) {
      if (issuingRef.current && ++failures.current >= 2 && mounted.current) setSwitched(true);
      else if (mounted.current) setError(e instanceof Error ? e.message : "failed");
      return null;
    } finally {
      if (mounted.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const issuing = state?.cert.issuing === true;
  issuingRef.current = issuing;
  useEffect(() => {
    if (!issuing || switched) return;
    const id = setInterval(() => void load(), ISSUING_POLL_MS);
    return () => clearInterval(id);
  }, [issuing, switched, load]);

  const call = useCallback(
    async (body: Record<string, unknown>): Promise<RemoteResult & { result?: string }> => {
      try {
        const json = await post(body);
        if (json?.success) {
          await load();
          return { ok: true, error: null, result: json.result };
        }
        return { ok: false, error: json?.error ?? "failed", result: json?.result };
      } catch {
        return { ok: false, error: "network" };
      }
    },
    [load],
  );

  const saveDdns = useCallback((body: DdnsSave) => call({ action: "save_ddns", ...body }), [call]);
  const updateNow = useCallback(() => call({ action: "update_now" }), [call]);
  const issueCert = useCallback(() => call({ action: "issue_cert" }), [call]);
  const revertCert = useCallback(() => call({ action: "revert_cert" }), [call]);

  return { state, error, isLoading, switched, refresh: load, saveDdns, updateNow, issueCert, revertCert };
}
