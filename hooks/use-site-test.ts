"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";
import type { SiteTestStatus } from "@/types/traffic-engine";

// The Traffic Engine site test: start, stop and poll. The run lives on the modem, so a
// page opened mid-run picks it up and an earlier result is still there after a reload.

const CGI_ENDPOINT = "/cgi-bin/quecmanager/network/video_optimizer.sh";
const POLL_MS = 1500;

export interface UseSiteTestReturn {
  status: SiteTestStatus | null;
  running: boolean;
  /** A start or stop request is in flight. */
  busy: boolean;
  start: (host: string) => Promise<MutationResult>;
  stop: () => Promise<MutationResult>;
}

export function useSiteTest(): UseSiteTestReturn {
  const [status, setStatus] = useState<SiteTestStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);
  // Bumped by start and stop, so an answer to an older poll cannot overwrite a newer state.
  const epochRef = useRef(0);

  const read = useCallback(async () => {
    const epoch = epochRef.current;
    try {
      const resp = await authFetch(`${CGI_ENDPOINT}?action=test_status`);
      if (!resp.ok) return;
      const json: SiteTestStatus = await resp.json();
      if (mountedRef.current && epoch === epochRef.current && json.success && json.state) {
        setStatus(json);
      }
    } catch {
      // A dropped poll is retried by the next one.
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const id = setTimeout(() => void read(), 0);
    return () => {
      mountedRef.current = false;
      clearTimeout(id);
    };
  }, [read]);

  const running = status?.state === "running";
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => void read(), POLL_MS);
    return () => clearInterval(id);
  }, [running, read]);

  const post = useCallback(async (body: Record<string, unknown>): Promise<MutationResult> => {
    setBusy(true);
    epochRef.current += 1;
    try {
      const resp = await authFetch(CGI_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!resp.ok) return { ok: false, error: null };
      const json = await resp.json();
      return json.success
        ? { ok: true, error: null }
        : { ok: false, error: json.error || null, detail: json.detail || null };
    } catch {
      return { ok: false, error: null };
    } finally {
      epochRef.current += 1;
      if (mountedRef.current) setBusy(false);
    }
  }, []);

  const start = useCallback(
    async (host: string) => {
      const result = await post({ action: "test_start", host });
      if (mountedRef.current && result.ok) {
        setStatus({ success: true, state: "running", host, stage: "dns" });
      }
      await read();
      return result;
    },
    [post, read],
  );

  const stop = useCallback(async () => {
    const result = await post({ action: "test_stop" });
    await read();
    return result;
  }, [post, read]);

  return { status, running, busy, start, stop };
}
