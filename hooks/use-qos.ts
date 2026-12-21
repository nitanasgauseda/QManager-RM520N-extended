"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { authFetch } from "@/lib/auth-fetch";

// QoS class and speed ceiling of the active data context. Read once per radio core (LTE/NSA or
// 5G SA); the poller watches for changes on its own, every 5 minutes. See docs/reference/qos.md.

const CGI = "/cgi-bin/quecmanager/cellular/qos.sh";

export type QosCore = "eps" | "5gs";
export type QosField = "class" | "dl" | "ul";

/** Rates in kbit/s; null when the modem never reported the field. */
export interface QosValue {
  class: number | null;
  dl: number | null;
  ul: number | null;
}

export interface QosChange {
  at: number;
  core: QosCore;
  changed: QosField[];
  from: QosValue;
  to: QosValue;
  apn_changed: boolean;
}

export interface QosReading {
  core: QosCore;
  class: number | null;
  /** Several classes on one context, so the one for ordinary data is unclear. */
  several: boolean;
  gbr_dl_kbps: number | null;
  gbr_ul_kbps: number | null;
  ambr_dl_kbps: number | null;
  ambr_ul_kbps: number | null;
  /** Epoch of the first stored value for this SIM; null before one exists. */
  first_at: number | null;
  /** The live value differs from the stored one and waits for a second reading. */
  pending: boolean;
  changes: QosChange[];
}

type QosResponse = ({ success: true } & QosReading) | { success: false; error?: string };

export function useQos(core: QosCore) {
  const [state, setState] = useState<{ core: QosCore; reading: QosReading | null; error: string | null } | null>(null);
  const runRef = useRef(0);

  const load = useCallback(async () => {
    const run = ++runRef.current;
    let next: { core: QosCore; reading: QosReading | null; error: string | null };
    try {
      const res = await authFetch(`${CGI}?core=${core}`);
      const json = (await res.json()) as QosResponse;
      next = json.success
        ? { core, reading: json, error: null }
        : { core, reading: null, error: json.error ?? "failed" };
    } catch {
      next = { core, reading: null, error: "network" };
    }
    if (run === runRef.current) setState(next);
  }, [core]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set after the await
    void load();
    return () => {
      runRef.current += 1;
    };
  }, [load]);

  const retry = useCallback(() => {
    setState(null);
    void load();
  }, [load]);

  // A result of the other core is stale, not an answer.
  const current = state?.core === core ? state : null;
  return { reading: current?.reading ?? null, error: current?.error ?? null, isLoading: current === null, retry };
}
