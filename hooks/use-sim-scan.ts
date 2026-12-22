"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { authFetch } from "@/lib/auth-fetch";

// Stored content of the operator's SIM files. The poller reads the SIM (hourly, or when asked);
// this hook only reads what it stored. See docs/reference/sim-scan.md.

const CGI = "/cgi-bin/quecmanager/cellular/sim_scan.sh";
const POLL_MS = 3000;
/** The poller reads the SIM within a cycle or two; about 20 reads take a few seconds. */
const GIVE_UP_MS = 60_000;

export interface SimFileChange {
  file: string;
  /** Raw hex; absent for the IMSI, whose content is never sent. */
  from?: string;
  to?: string;
}

export interface SimScan {
  first_at: number | null;
  checked_at: number | null;
  result: "ok" | "busy" | "unreadable" | "unwritable" | null;
  pending: boolean;
  files: Partial<Record<string, string>>;
  changes: { at: number; changes: SimFileChange[] }[];
  names: Record<string, string>;
}

export function useSimScan() {
  const [data, setData] = useState<SimScan | null>(null);
  const [failed, setFailed] = useState(false);
  const [scanning, setScanning] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async (): Promise<SimScan | null> => {
    try {
      const json = await (await authFetch(CGI)).json();
      if (!json.success) throw new Error(json.error);
      if (alive.current) {
        setData(json as SimScan);
        setFailed(false);
      }
      return json as SimScan;
    } catch {
      if (alive.current) setFailed(true);
      return null;
    }
  }, []);

  useEffect(() => {
    alive.current = true;
     
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  /** Ask for a reading now and wait for it; false when none came. */
  const scan = useCallback(async (): Promise<boolean> => {
    setScanning(true);
    try {
      const before = (await load())?.checked_at ?? 0;
      const json = await (
        await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "scan" }),
        })
      ).json();
      if (!json.success) return false;
      const until = Date.now() + GIVE_UP_MS;
      while (alive.current && Date.now() < until) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        const next = await load();
        if ((next?.checked_at ?? 0) > before) return next?.result === "ok";
      }
      return false;
    } catch {
      return false;
    } finally {
      if (alive.current) setScanning(false);
    }
  }, [load]);

  return { data, failed, scanning, scan, reload: load };
}
