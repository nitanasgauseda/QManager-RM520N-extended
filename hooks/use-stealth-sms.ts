"use client";

import { useCallback } from "react";

import { arr, num, obj, str, useCgiResource } from "./use-cgi-resource";

// Hidden SMS detector: config, last check, flagged log and the honest limits.

export const STEALTH_KINDS = ["class0", "type0", "replace", "sim_download", "wap_push", "port", "mwi"] as const;
export type StealthKind = (typeof STEALTH_KINDS)[number] | "other";

export interface StealthEntry {
  t: number;
  sender: string | null;
  kind: StealthKind;
  pid: number | null;
  dcs: number | null;
  port: number | null;
  len: number | null;
}
export interface StealthCheck {
  t: number;
  status: "ok" | "busy" | "error";
  scanned: number;
  flagged: number;
  new: number;
}
export interface StealthState {
  enabled: boolean;
  running: boolean;
  last_check: StealthCheck | null;
  log: StealthEntry[];
  log_total: number;
  limits: { id: string; text: string }[];
}

const KINDS = new Set<string>(STEALTH_KINDS);

function parse(json: Record<string, unknown>): StealthState {
  const c = obj(json.config) ?? {};
  const l = obj(json.last_check);
  const log = arr(json.log).flatMap((e): StealthEntry[] => {
    const t = num(e.t);
    if (t === null) return [];
    const k = String(e.kind);
    return [
      {
        t,
        sender: str(e.sender),
        kind: (KINDS.has(k) ? k : "other") as StealthKind,
        pid: num(e.pid),
        dcs: num(e.dcs),
        port: num(e.port),
        len: num(e.len),
      },
    ];
  });
  return {
    enabled: c.enabled === true,
    running: json.running === true,
    last_check:
      l && num(l.t) !== null
        ? {
            t: num(l.t)!,
            status: l.status === "busy" || l.status === "error" ? l.status : "ok",
            scanned: num(l.scanned) ?? 0,
            flagged: num(l.flagged) ?? 0,
            new: num(l.new) ?? 0,
          }
        : null,
    log,
    log_total: num(json.log_total) ?? log.length,
    limits: arr(json.limits).flatMap((x) => (str(x.id) && str(x.text) ? [{ id: str(x.id)!, text: str(x.text)! }] : [])),
  };
}

export function useStealthSms() {
  const r = useCgiResource("/cgi-bin/quecmanager/cellular/stealth_sms.sh", parse, {
    pollMs: 3_000,
    pollWhile: (s) => s.running,
  });
  const { post } = r;
  const save = useCallback((enabled: boolean) => post("save", { action: "save", enabled }), [post]);
  const checkNow = useCallback(() => post("check_now", { action: "check_now" }), [post]);
  const clearLog = useCallback(() => post("clear_log", { action: "clear_log" }), [post]);
  return { ...r, save, checkNow, clearLog };
}
