"use client";

import { useCallback } from "react";

import { arr, num, obj, str, useCgiResource } from "./use-cgi-resource";

// Honeypot on the cellular side: config, stats, recent hits and bans from one GET.

export const HONEYPOT_PORTS = [22, 23, 2323, 8080] as const;

export interface HoneypotConfig {
  enabled: boolean;
  ports: number[];
  autoban: boolean;
  ban_after: number;
}
export interface HoneypotHit {
  t: number;
  src: string;
  port: number | null;
  proto: string | null;
  user: string | null;
  pass: string | null;
  banner: string | null;
  path: string | null;
  ua: string | null;
}
export interface HoneypotCount {
  value: string;
  count: number;
}
export interface HoneypotBan {
  ip: string;
  t: number | null;
  port: number | null;
}
export type HoneypotSkipReason = "wan_blocked" | "web_ui" | "forwarded" | "other";
export interface HoneypotSkipped {
  port: number;
  reason: HoneypotSkipReason;
}
export interface HoneypotState {
  config: HoneypotConfig;
  running: boolean;
  stats: {
    total: number;
    unique: number;
    per_port: { port: number; count: number }[];
    top_sources: HoneypotCount[];
    top_users: HoneypotCount[];
    top_passwords: HoneypotCount[];
  };
  recent: HoneypotHit[];
  bans: HoneypotBan[];
  /** Ports the running honeypot left alone, and why; empty when it is stopped. */
  skipped: HoneypotSkipped[];
}

const SKIP_REASONS = new Set(["wan_blocked", "web_ui", "forwarded"]);

// Top-N lists come as [{value|ip|src|user|pass, count}] or [[value, count]].
function counts(v: unknown): HoneypotCount[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => {
    if (Array.isArray(e) && e.length >= 2) return [{ value: String(e[0]), count: num(e[1]) ?? 0 }];
    const o = obj(e);
    if (!o) return [];
    const value = str(o.value) ?? str(o.ip) ?? str(o.src) ?? str(o.user) ?? str(o.pass) ?? str(o.name);
    return value === null ? [] : [{ value, count: num(o.count) ?? num(o.n) ?? 0 }];
  });
}

function perPort(v: unknown): { port: number; count: number }[] {
  if (Array.isArray(v)) {
    return arr(v).flatMap((o) => (num(o.port) !== null ? [{ port: num(o.port)!, count: num(o.count) ?? 0 }] : []));
  }
  const o = obj(v);
  if (!o) return [];
  return Object.entries(o).flatMap(([k, c]) => (/^\d+$/.test(k) ? [{ port: Number(k), count: num(c) ?? 0 }] : []));
}

function parse(json: Record<string, unknown>): HoneypotState {
  const c = obj(json.config) ?? {};
  const st = obj(json.stats) ?? {};
  const ports = Array.isArray(c.ports) ? c.ports.filter((p): p is number => typeof p === "number") : [];
  const recent = arr(json.recent).flatMap((h) => {
    const t = num(h.t);
    const src = str(h.src);
    if (t === null || !src) return [];
    return [
      {
        t,
        src,
        port: num(h.port),
        proto: str(h.proto),
        user: str(h.user),
        pass: str(h.pass),
        banner: str(h.banner),
        path: str(h.path),
        ua: str(h.ua),
      },
    ];
  });
  const bansRaw = Array.isArray(json.bans) ? json.bans : [];
  const bans = bansRaw.flatMap((b): HoneypotBan[] => {
    if (typeof b === "string") return [{ ip: b, t: null, port: null }];
    const o = obj(b);
    const ip = str(o?.ip) ?? str(o?.src);
    return ip ? [{ ip, t: num(o?.t), port: num(o?.port) }] : [];
  });
  const skipped = arr(obj(json.status)?.skipped).flatMap((k): HoneypotSkipped[] => {
    const port = num(k.port);
    if (port === null) return [];
    const r = String(k.reason);
    return [{ port, reason: (SKIP_REASONS.has(r) ? r : "other") as HoneypotSkipReason }];
  });
  return {
    config: {
      enabled: c.enabled === true,
      ports,
      autoban: c.autoban !== false,
      ban_after: num(c.ban_after) ?? 3,
    },
    running: json.running === true,
    stats: {
      total: num(st.total) ?? num(st.hits) ?? recent.length,
      unique: num(st.unique) ?? num(st.unique_sources) ?? new Set(recent.map((r) => r.src)).size,
      per_port: perPort(st.per_port ?? st.ports),
      top_sources: counts(st.top_sources),
      top_users: counts(st.top_users ?? st.top_usernames),
      top_passwords: counts(st.top_passwords),
    },
    recent,
    bans,
    skipped,
  };
}

export function useHoneypot() {
  const r = useCgiResource("/cgi-bin/quecmanager/system/honeypot.sh", parse);
  const { post } = r;
  const save = useCallback((c: HoneypotConfig) => post("save", { action: "save", ...c }), [post]);
  const unban = useCallback((ip: string) => post(`unban:${ip}`, { action: "unban", ip }), [post]);
  const clearLog = useCallback(() => post("clear_log", { action: "clear_log" }), [post]);
  return { ...r, save, unban, clearLog };
}
