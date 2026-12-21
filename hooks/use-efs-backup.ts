"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// Modem calibration (EFS/NV) backup: read-only dump of the NAND partitions into one archive.
// Polls only while a backup job runs. Contract: docs/reference/efs-backup.md.
export const EFS_CGI = "/cgi-bin/quecmanager/system/efs_backup.sh";
export const EFS_DOWNLOAD_URL = `${EFS_CGI}?download=1`;
const POLL_MS = 2_000;
/** Polls to wait for a just-started job to show as running before calling it settled. */
const START_GRACE_POLLS = 5;

export interface EfsPartition {
  name: string;
  mtd: number | null;
  /** Raw partition size in bytes. */
  size: number | null;
  /** Bytes actually read into the archive. */
  bytes: number | null;
  error: string | null;
}

export interface EfsArchive {
  name: string;
  size: number | null;
  /** Epoch seconds, or null when the backend gave nothing parseable. */
  created: number | null;
  tool: string | null;
  /** "partial" when efs2 (IMEI, calibration) could not be read. */
  result: "complete" | "partial" | null;
  partitions: EfsPartition[];
}

export interface EfsProgress {
  step: number;
  total: number;
  /** Reading partitions, or packing the archive after the last one. */
  phase: "read" | "pack";
  name: string;
}

export interface EfsBackupState {
  running: boolean;
  progress: EfsProgress | null;
  archive: EfsArchive | null;
  lastError: string | null;
}

/** A backup job this page started has settled; `id` is unique per run for the sonner toast. */
export interface EfsJobOutcome {
  id: string;
  result: "ok" | "partial" | "failed";
  error: string | null;
}

export type EfsBusy = "create" | "delete" | null;

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = /^0x/i.test(v) ? Number.parseInt(v, 16) : Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

function epoch(v: unknown): number | null {
  const n = num(v);
  if (n !== null) return n > 1e12 ? Math.round(n / 1000) : n;
  if (typeof v === "string") {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? Math.round(ms / 1000) : null;
  }
  return null;
}

function partitions(v: unknown): EfsPartition[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((p) => {
    if (!p || typeof p !== "object") return [];
    const o = p as Record<string, unknown>;
    const name = str(o.name);
    if (!name) return [];
    return [{ name, mtd: num(o.mtd), size: num(o.size), bytes: num(o.bytes), error: str(o.error) }];
  });
}

// The receipt fields may sit on the archive itself or inside its manifest.
function parseArchive(v: unknown): EfsArchive | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const name = str(o.name);
  if (!name) return null;
  const m = o.manifest && typeof o.manifest === "object" ? (o.manifest as Record<string, unknown>) : {};
  return {
    name,
    size: num(o.size),
    created: epoch(o.created ?? m.created),
    tool: str(o.tool) ?? str(m.tool),
    result: o.result === "complete" || o.result === "partial" ? o.result : null,
    partitions: partitions(o.partitions ?? m.partitions),
  };
}

function parseProgress(v: unknown): EfsProgress | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const step = num(o.step);
  const total = num(o.total);
  if (step === null || total === null || total <= 0) return null;
  return {
    step: Math.max(0, Math.min(step, total)),
    total,
    phase: o.phase === "pack" ? "pack" : "read",
    name: str(o.name) ?? "",
  };
}

function parse(json: Record<string, unknown>): EfsBackupState {
  const running = json.running === true;
  return {
    running,
    progress: running ? parseProgress(json.progress) : null,
    archive: parseArchive(json.archive),
    lastError: str(json.last_error),
  };
}

export function useEfsBackup() {
  const [state, setState] = useState<EfsBackupState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState<EfsBusy>(null);
  const [outcome, setOutcome] = useState<EfsJobOutcome | null>(null);
  const mounted = useRef(true);
  // Armed only by create(): a job found running on mount, or a result left from before, never toasts.
  const job = useRef<{
    at: number;
    before: number | null;
    beforeError: string | null;
    seenRunning: boolean;
    polls: number;
  } | null>(null);

  const settle = useCallback((s: EfsBackupState) => {
    const j = job.current;
    if (!j) return;
    if (s.running) {
      j.seenRunning = true;
      return;
    }
    j.polls += 1;
    const changed = (s.archive?.created ?? null) !== j.before;
    const newError = s.lastError !== null && s.lastError !== j.beforeError;
    if (!j.seenRunning && !changed && !newError && j.polls < START_GRACE_POLLS) return;
    job.current = null;
    // A failed run keeps the previous archive and records last_error, so "unchanged" means failed.
    const failedParts = s.archive?.partitions.filter((p) => p.error).length ?? 0;
    const partial = s.archive?.result === "partial" || failedParts > 0;
    const result: EfsJobOutcome["result"] = !s.archive || !changed ? "failed" : partial ? "partial" : "ok";
    setOutcome({ id: `efs-backup-${j.at}`, result, error: result === "failed" ? (s.lastError ?? "failed") : null });
  }, []);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      const res = await authFetch(EFS_CGI);
      const json = await res.json();
      if (!mounted.current) return true;
      if (!json?.success) throw new Error(json?.error ?? "failed");
      const s = parse(json);
      setState(s);
      settle(s);
      return true;
    } catch {
      return false;
    } finally {
      if (mounted.current) setIsLoading(false);
    }
  }, [settle]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const running = state?.running === true;
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!running && !armed) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void load().then(() => setArmed(job.current !== null));
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [running, armed, load]);

  const post = useCallback(
    async (kind: Exclude<EfsBusy, null>): Promise<MutationResult> => {
      setBusy(kind);
      try {
        const res = await authFetch(EFS_CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: kind }),
        });
        const json = await res.json();
        if (json?.success && kind === "create") {
          job.current = {
            at: Date.now(),
            before: state?.archive?.created ?? null,
            beforeError: state?.lastError ?? null,
            seenRunning: false,
            polls: 0,
          };
          setArmed(true);
        }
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
    [load, state?.archive?.created, state?.lastError],
  );

  /**
   * Fetches the archive into memory and checks its length before the caller saves it, so a download
   * that was cut short is never mistaken for a good copy (and the modem's copy is never removed for it).
   */
  const download = useCallback(async (): Promise<{ ok: true; blob: Blob } | { ok: false; error: string }> => {
    try {
      const res = await authFetch(EFS_DOWNLOAD_URL);
      if (!res.ok) return { ok: false, error: "failed" };
      const blob = await res.blob();
      const expected = Number(res.headers.get("Content-Length"));
      if (blob.size === 0 || (Number.isFinite(expected) && expected > 0 && blob.size !== expected)) {
        return { ok: false, error: "save_incomplete" };
      }
      return { ok: true, blob };
    } catch {
      return { ok: false, error: "failed" };
    }
  }, []);

  const create = useCallback(() => post("create"), [post]);
  const remove = useCallback(() => post("delete"), [post]);

  return { state, isLoading, busy, outcome, refresh: load, create, remove, download };
}
