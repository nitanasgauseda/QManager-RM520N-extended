"use client";

import { useCallback } from "react";

import { arr, num, obj, str, useCgiResource } from "./use-cgi-resource";

// System Settings → Privacy: new public IP, decoy traffic and the duress password.

// ---- New public IP -----------------------------------------------------------------

export type IpRotateMode = "interval" | "daily";
export interface IpRotateConfig {
  enabled: boolean;
  mode: IpRotateMode;
  interval_h: number;
  hour: number;
}
export interface IpRotateResult {
  t: number;
  old_v4: string | null;
  new_v4: string | null;
  old_v6: string | null;
  new_v6: string | null;
  changed: boolean;
  duration_s: number | null;
  ippt: boolean;
  /** Whether the router behind IP Passthrough came back; null when it was not checked. */
  ippt_host_ok: boolean | null;
  error: string | null;
}
export interface IpRotateState {
  config: IpRotateConfig;
  running: boolean;
  progress: { step: number; total: number } | null;
  last: IpRotateResult | null;
  history: IpRotateResult[];
  next_run: number | null;
}

function parseResult(v: unknown): IpRotateResult | null {
  const o = obj(v);
  const t = num(o?.t);
  if (!o || t === null) return null;
  return {
    t,
    old_v4: str(o.old_v4),
    new_v4: str(o.new_v4),
    old_v6: str(o.old_v6),
    new_v6: str(o.new_v6),
    changed: o.changed === true,
    duration_s: num(o.duration_s),
    ippt: o.ippt === true,
    ippt_host_ok: typeof o.ippt_host_ok === "boolean" ? o.ippt_host_ok : null,
    error: str(o.error),
  };
}

function parseIpRotate(json: Record<string, unknown>): IpRotateState {
  const c = obj(json.config) ?? {};
  const p = obj(json.progress);
  const running = json.running === true;
  return {
    config: {
      enabled: c.enabled === true,
      mode: c.mode === "daily" ? "daily" : "interval",
      interval_h: num(c.interval_h) ?? 6,
      hour: num(c.hour) ?? 4,
    },
    running,
    progress: running && p && num(p.step) !== null ? { step: num(p.step)!, total: num(p.total) ?? 6 } : null,
    last: parseResult(json.last),
    history: arr(json.history).flatMap((h) => parseResult(h) ?? []),
    next_run: num(json.next_run),
  };
}

export function useIpRotate() {
  const r = useCgiResource("/cgi-bin/quecmanager/network/ip_rotate.sh", parseIpRotate, {
    pollWhile: (s) => s.running,
  });
  const { post } = r;
  const save = useCallback((c: IpRotateConfig) => post("save", { action: "save", ...c }), [post]);
  const now = useCallback(() => post("now", { action: "now" }), [post]);
  return { ...r, save, now };
}

// ---- Decoy traffic -----------------------------------------------------------------

export type ChaffIntensity = "low" | "medium" | "high";
export type ChaffHours = "all" | "night" | "day";
export interface ChaffConfig {
  enabled: boolean;
  monthly_mb: number;
  intensity: ChaffIntensity;
  hours: ChaffHours;
}
export interface ChaffState {
  config: ChaffConfig;
  usage: { month: string; bytes: number; requests: number };
  last_fire: { t: number; bytes: number; requests: number; ok: boolean } | null;
}

const INTENSITIES: readonly string[] = ["low", "medium", "high"];
const HOURS: readonly string[] = ["all", "night", "day"];

function parseChaff(json: Record<string, unknown>): ChaffState {
  const c = obj(json.config) ?? {};
  const u = obj(json.usage) ?? {};
  const l = obj(json.last_fire);
  return {
    config: {
      enabled: c.enabled === true,
      monthly_mb: num(c.monthly_mb) ?? 2000,
      intensity: (INTENSITIES.includes(String(c.intensity)) ? c.intensity : "low") as ChaffIntensity,
      hours: (HOURS.includes(String(c.hours)) ? c.hours : "all") as ChaffHours,
    },
    usage: { month: str(u.month) ?? "", bytes: num(u.bytes) ?? 0, requests: num(u.requests) ?? 0 },
    last_fire:
      l && num(l.t) !== null
        ? { t: num(l.t)!, bytes: num(l.bytes) ?? 0, requests: num(l.requests) ?? 1, ok: l.ok !== false }
        : null,
  };
}

export function useChaff() {
  const r = useCgiResource("/cgi-bin/quecmanager/network/chaff.sh", parseChaff);
  const { post } = r;
  const save = useCallback((c: ChaffConfig) => post("save", { action: "save", ...c }), [post]);
  return { ...r, save };
}

// ---- Duress password ---------------------------------------------------------------

export const DURESS_ACTIONS = ["secrets", "remote_access", "tailscale", "ssh_keys", "telegram", "airplane"] as const;
export type DuressAction = (typeof DURESS_ACTIONS)[number];
export type DuressActions = Record<DuressAction, boolean>;
export interface DuressState {
  enabled: boolean;
  actions: DuressActions;
  hash_set: boolean;
  fired_at: number | null;
}

function parseDuress(json: Record<string, unknown>): DuressState {
  const a = obj(json.actions) ?? {};
  const actions = Object.fromEntries(
    DURESS_ACTIONS.map((k) => [k, k === "airplane" ? a[k] === true : a[k] !== false]),
  ) as DuressActions;
  return { enabled: json.enabled === true, actions, hash_set: json.hash_set === true, fired_at: num(json.fired_at) };
}

export function useDuress() {
  const r = useCgiResource("/cgi-bin/quecmanager/system/duress.sh", parseDuress);
  const { post } = r;
  const save = useCallback(
    (enabled: boolean, actions: DuressActions) => post("save", { action: "save", enabled, actions }),
    [post],
  );
  // The password never re-renders anywhere; the hook only forwards it.
  const setPassword = useCallback(
    (currentPassword: string, password: string) =>
      post("set_password", { action: "set_password", current_password: currentPassword, password }, false),
    [post],
  );
  const clear = useCallback(() => post("clear", { action: "clear" }), [post]);
  return { ...r, save, setPassword, clear };
}
