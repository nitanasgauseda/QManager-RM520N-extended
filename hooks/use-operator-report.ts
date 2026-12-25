"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";

// What the operator's network did, from data the poller already keeps (monitoring/operator_report.sh).
const CGI = "/cgi-bin/quecmanager/monitoring/operator_report.sh";
const POLL_MS = 60_000;

export type ReportRange = "24h" | "7d" | "30d";

/** LTE carries a class or a speed ceiling (kbit/s); null = the modem did not report it. */
export interface QosValue {
  class: number | null;
  dl: number | null;
  ul: number | null;
}

export type ReportEvent =
  | { at: number; kind: "boot" | "qm" | "ip" | "radio" }
  /** f: the text of the warning. */
  | { at: number; kind: "guard"; f: string[] }
  /** f: eNB, cell id, what changed (tac, pci, channel, bw), old value, new value. */
  | { at: number; kind: "cell"; f: string[] }
  | { at: number; kind: "qos"; core: string; changed: string[]; from: QosValue; to: QosValue };

export interface ReportCell {
  radio: "L" | "N";
  enb: string;
  pci: string;
  band: string;
  minutes: number;
  last: number;
  rsrp: number | null;
  rsrp_min: number | null;
  rsrp_max: number | null;
  sinr: number | null;
  /** Average share of the cell's capacity in busy minutes, percent. */
  share: number | null;
  busy_mbps: number | null;
  tac: number | null;
  channel: number | null;
  first_seen: number | null;
  /** LTE bandwidth index, 0-5. */
  bw: number | null;
}

export interface OperatorReport {
  range: ReportRange;
  now: number;
  start: number;
  log_since: number | null;
  sources: { history: boolean; ip: boolean; cells: boolean };
  stats: {
    minutes: number;
    first: number | null;
    /** Minutes with a 5G indication. */
    shown: number;
    /** Busy 5G minutes by what carried the data: a 5G carrier, LTE only, or nothing at the moment of the reading. */
    real: number;
    lte_only: number;
    unclear: number;
    measured_since: number | null;
    nr_share: number | null;
    anchor_changes: number;
  } | null;
  outages: { count: number; down_s: number };
  latency: { median_ms: number | null; hours: { h: number; ms: number; n: number; slow: boolean }[] };
  counts: { qos: number; ip: number; cell: number; guard: number; boot: number; qm: number; radio: number };
  cells: ReportCell[];
  events: ReportEvent[];
}

export function useOperatorReport(range: ReportRange) {
  const [data, setData] = useState<OperatorReport | null>(null);
  const [error, setError] = useState(false);
  // The answer to an earlier range must not land on the range now shown.
  const wanted = useRef(range);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`${CGI}?range=${range}`);
      const json = await res.json();
      if (wanted.current !== range) return;
      if (!json?.success) throw new Error("failed");
      setData(json as OperatorReport);
      setError(false);
    } catch {
      if (wanted.current === range) setError(true);
    }
  }, [range]);

  useEffect(() => {
    wanted.current = range;
    const first = setTimeout(() => void load(), 0);
    const id = setInterval(() => void load(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load, range]);

  return { data, error, refresh: load };
}
