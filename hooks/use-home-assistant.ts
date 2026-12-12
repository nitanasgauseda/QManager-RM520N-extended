"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { MutationResult } from "@/types/mutation-result";

// Home Assistant (MQTT) and Prometheus export settings. Fetched on mount and after each action; polls only during a client install.
const CGI = "/cgi-bin/quecmanager/system/homeauto.sh";

export interface MqttConfig {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  interval: number;
  discovery: boolean;
  topic: string;
}

export interface HomeAutoConfig {
  mqtt: MqttConfig;
  prometheus: { enabled: boolean };
}

export type MqttState = "ok" | "error" | "no_client" | "off";

export interface HomeAutoState {
  config: HomeAutoConfig;
  password_set: boolean;
  token_set: boolean;
  client: "mosquitto" | "curl" | "none";
  status: {
    mqtt?: { state: MqttState; last_ok?: number | null; error?: string | null };
    /** The background client install, or null when none has run. */
    install?: { state: "running" | "done" | "failed" } | null;
  };
}

export interface HomeAutoSave extends HomeAutoConfig {
  /** Only when the user typed a new one; omitted keeps the stored password. */
  password?: string;
}

type Reply = { success?: boolean; error?: string; detail?: string; token?: string; state?: string };
/** Poll while the client install runs in the background. */
const INSTALL_POLL_MS = 3_000;

export function useHomeAssistant() {
  const [state, setState] = useState<HomeAutoState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!json?.success) throw new Error(json?.detail || json?.error || "failed");
      if (mounted.current) {
        setState({
          config: json.config,
          password_set: json.password_set === true,
          token_set: json.token_set === true,
          client: json.client ?? "none",
          status: json.status ?? {},
        });
        setError(null);
      }
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "failed");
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

  const installing = state?.status.install?.state === "running";
  useEffect(() => {
    if (!installing) return;
    const id = setInterval(() => void load(), INSTALL_POLL_MS);
    return () => clearInterval(id);
  }, [installing, load]);

  const call = useCallback(
    async (body: Record<string, unknown>): Promise<MutationResult & { token?: string; state?: string }> => {
      try {
        const res = await authFetch(CGI, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json: Reply = await res.json();
        await load();
        if (json?.success) return { ok: true, error: null, token: json.token, state: json.state };
        // The test action reports its failure as free text in `error`, with no `detail`.
        return { ok: false, error: json?.error ?? "failed", detail: json?.detail || json?.error || null };
      } catch {
        return { ok: false, error: "network" };
      }
    },
    [load],
  );

  const save = useCallback((body: HomeAutoSave) => call({ action: "save", ...body }), [call]);
  const test = useCallback(() => call({ action: "test" }), [call]);
  const installClient = useCallback(() => call({ action: "install_client" }), [call]);
  const newToken = useCallback(() => call({ action: "metrics_token_new" }), [call]);

  return { state, error, isLoading, installing, refresh: load, save, test, installClient, newToken };
}
