"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { authFetch } from "@/lib/auth-fetch";

// Link Check: live link snapshot, polled every 2 s while the page is visible.
// The first successful call asks for `full=1`, which adds the slow-changing settings block.

const CGI = "/cgi-bin/quecmanager/cellular/link_check.sh";
const POLL_MS = 2000;

export type LinkRat = "NSA" | "SA" | "LTE" | "none";
export type LinkTech = "LTE" | "NR";

export interface LinkCarrier {
  role: "PCC" | "SCC";
  tech: LinkTech;
  band: string;
  bw_mhz: number | null;
  pci: number | null;
  rsrp: number | null;
  rsrq: number | null;
  sinr: number | null;
}

export interface LinkPortSet {
  rsrp: (number | null)[] | null;
  sinr: (number | null)[] | null;
}

export interface LinkLayers {
  dl: number;
  ul: number;
}

export interface LinkSettings {
  ambr_dl_kbps: number | null;
  ambr_ul_kbps: number | null;
  lte_ca: boolean | null;
  nr_ca: boolean | null;
  nr_4x4: boolean | null;
  ul_256qam: boolean | null;
}

export interface LinkSnapshot {
  at: number;
  rat: LinkRat;
  carriers: LinkCarrier[];
  antennas: { lte: LinkPortSet; nr: LinkPortSet };
  layers: { lte: LinkLayers | null; nr: LinkLayers | null };
}

interface LinkResponse extends Partial<LinkSnapshot> {
  success: boolean;
  error?: string;
  settings?: LinkSettings;
}

/** Share of samples at 1, 2, 3 and 4 download streams. */
export type StreamTally = [number, number, number, number];
const EMPTY_TALLY: StreamTally = [0, 0, 0, 0];

/** The layers that carry the download: NR whenever 5G is up, LTE otherwise. */
export function downloadLayers(s: LinkSnapshot): LinkLayers | null {
  if (s.rat === "LTE") return s.layers.lte;
  if (s.rat === "NSA" || s.rat === "SA") return s.layers.nr;
  return null;
}

function addSample(tally: StreamTally, dl: number): StreamTally {
  const i = Math.min(Math.max(Math.round(dl), 1), 4) - 1;
  const next = [...tally] as StreamTally;
  next[i] += 1;
  return next;
}

export function useLinkCheck({ loadActive }: { loadActive: boolean }) {
  const [snapshot, setSnapshot] = useState<LinkSnapshot | null>(null);
  const [settings, setSettings] = useState<LinkSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<StreamTally>(EMPTY_TALLY);
  const [load, setLoad] = useState<StreamTally>(EMPTY_TALLY);

  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const haveSettingsRef = useRef(false);
  const loadActiveRef = useRef(loadActive);

  useEffect(() => {
    loadActiveRef.current = loadActive;
  }, [loadActive]);

  const fetchOnce = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await authFetch(haveSettingsRef.current ? CGI : `${CGI}?full=1`);
      const json = (await res.json()) as LinkResponse;
      if (!mountedRef.current) return;
      if (!json.success || !json.rat) {
        setError(json.error ?? "failed");
        return;
      }
      const snap: LinkSnapshot = {
        at: json.at ?? Date.now() / 1000,
        rat: json.rat,
        carriers: json.carriers ?? [],
        antennas: json.antennas ?? { lte: { rsrp: null, sinr: null }, nr: { rsrp: null, sinr: null } },
        layers: json.layers ?? { lte: null, nr: null },
      };
      setSnapshot(snap);
      setError(null);
      if (json.settings) {
        haveSettingsRef.current = true;
        setSettings(json.settings);
      }
      const layers = downloadLayers(snap);
      if (layers && layers.dl > 0) {
        setSession((t) => addSample(t, layers.dl));
        if (loadActiveRef.current) setLoad((t) => addSample(t, layers.dl));
      }
    } catch {
      if (mountedRef.current) setError("network");
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const tick = async () => {
      if (cancelled || document.hidden) return;
      await fetchOnce();
      if (cancelled || document.hidden) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(tick, POLL_MS);
    };

    const onVisibility = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      if (!document.hidden) void tick();
    };

    void tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [fetchOnce]);

  const resetTallies = useCallback(() => {
    setSession(EMPTY_TALLY);
    setLoad(EMPTY_TALLY);
  }, []);
  const resetLoad = useCallback(() => setLoad(EMPTY_TALLY), []);

  return {
    snapshot,
    settings,
    error,
    isLoading: snapshot === null && error === null,
    retry: fetchOnce,
    session,
    load,
    resetTallies,
    resetLoad,
  };
}
