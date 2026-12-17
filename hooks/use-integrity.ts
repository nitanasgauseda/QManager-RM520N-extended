"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// File integrity monitor: config, baseline, last result. Polls only while a check or baseline runs.
const CGI = "/cgi-bin/quecmanager/system/integrity.sh";
const POLL_MS = 2_000;

export type IntegrityGroup = "system" | "accounts" | "startup" | "qmanager" | "entware";
export const INTEGRITY_GROUPS: readonly IntegrityGroup[] = ["accounts", "startup", "system", "qmanager", "entware"];
export type IntegrityWhat = "content" | "mode" | "owner" | "size" | "link";

export interface IntegrityConfig {
  enabled: boolean;
  hour: number;
}

export interface IntegrityEntry {
  path: string;
  group: IntegrityGroup;
  what?: IntegrityWhat[];
}

export interface IntegrityResult {
  checked_at: number;
  duration_s: number;
  files: number;
  baseline_at: number | null;
  qmanager_updated: boolean;
  added: IntegrityEntry[];
  removed: IntegrityEntry[];
  changed: IntegrityEntry[];
  /** Uncapped totals; the lists above stop at 200. */
  counts: { added: number; removed: number; changed: number };
  /** Uncapped changes per group. */
  groups: Record<IntegrityGroup, number>;
}

export interface IntegrityState {
  config: IntegrityConfig;
  running: boolean;
  /** What the running job does: compare against the baseline, or record one. */
  kind: "check" | "baseline" | null;
  /** 0-100 while running, null when the backend gives no figure. */
  progress: number | null;
  baseline: { at: number; files: number } | null;
  last: IntegrityResult | null;
}

export type IntegrityBusy = "save" | "check" | "accept" | null;

const GROUPS = new Set<string>(INTEGRITY_GROUPS);
const WHATS = new Set<string>(["content", "mode", "owner", "size", "link"]);

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

function entries(v: unknown): IntegrityEntry[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => {
    if (!e || typeof e !== "object") return [];
    const o = e as Record<string, unknown>;
    if (typeof o.path !== "string") return [];
    const group = (typeof o.group === "string" && GROUPS.has(o.group) ? o.group : "system") as IntegrityGroup;
    const what = Array.isArray(o.what) ? o.what.filter((w): w is IntegrityWhat => typeof w === "string" && WHATS.has(w)) : undefined;
    return [{ path: o.path, group, what }];
  });
}

// The progress file may hold a number or an object with one; anything else is "no figure".
function progressOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.min(100, Math.round(v)));
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.progress === "number") return progressOf(o.progress);
    if (typeof o.percent === "number") return progressOf(o.percent);
  }
  return null;
}

function countOf(o: Record<string, unknown>, key: "added" | "removed" | "changed", list: IntegrityEntry[]) {
  const counts = o.counts && typeof o.counts === "object" ? (o.counts as Record<string, unknown>) : {};
  return num(counts[key], num(o[`${key}_count`], list.length));
}

function parseLast(v: unknown): IntegrityResult | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.checked_at !== "number") return null;
  const added = entries(o.added);
  const removed = entries(o.removed);
  const changed = entries(o.changed);
  const g = o.groups && typeof o.groups === "object" ? (o.groups as Record<string, unknown>) : null;
  const listed = (k: IntegrityGroup) => [...added, ...removed, ...changed].filter((e) => e.group === k).length;
  const groups = Object.fromEntries(INTEGRITY_GROUPS.map((k) => [k, num(g?.[k], listed(k))])) as Record<IntegrityGroup, number>;
  return {
    checked_at: o.checked_at,
    duration_s: num(o.duration_s),
    files: num(o.files),
    baseline_at: typeof o.baseline_at === "number" ? o.baseline_at : null,
    qmanager_updated: o.qmanager_updated === true,
    added,
    removed,
    changed,
    counts: { added: countOf(o, "added", added), removed: countOf(o, "removed", removed), changed: countOf(o, "changed", changed) },
    groups,
  };
}

function parse(json: Record<string, unknown>): IntegrityState {
  const c = (json.config ?? {}) as Record<string, unknown>;
  const b = json.baseline as Record<string, unknown> | null | undefined;
  const running = json.running === true;
  return {
    config: { enabled: c.enabled === true, hour: num(c.hour, 3) },
    running,
    kind: running && (json.kind === "check" || json.kind === "baseline") ? json.kind : null,
    progress: running ? progressOf(json.progress) : null,
    baseline: b && typeof b.at === "number" ? { at: b.at, files: num(b.files) } : null,
    last: parseLast(json.last),
  };
}

export function useIntegrity() {
  const [state, setState] = useState<IntegrityState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<IntegrityBusy>(null);
  const mounted = useRef(true);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!mounted.current) return true;
      if (!json?.success) throw new Error(json?.error ?? "failed");
      setState(parse(json));
      setFailed(false);
      return true;
    } catch {
      if (mounted.current) setFailed(true);
      return false;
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

  const running = state?.running === true;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [running, load]);

  const post = useCallback(
    async (kind: Exclude<IntegrityBusy, null>, body: Record<string, unknown>): Promise<MutationResult> => {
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

  const save = useCallback((c: IntegrityConfig) => post("save", { action: "save", enabled: c.enabled, hour: c.hour }), [post]);
  const check = useCallback(() => post("check", { action: "check" }), [post]);
  const accept = useCallback(() => post("accept", { action: "accept" }), [post]);

  return { state, isLoading, failed, busy, refresh: load, save, check, accept };
}
