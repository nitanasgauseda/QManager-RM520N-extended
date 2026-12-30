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

/** Share of one carrier's radio resources given to this modem. */
export interface LinkShare {
  tech: LinkTech;
  arfcn: number;
  share_pct: number;
}

/** Streams of one carrier, as nr5g_mimo_info / lte_mimo_info list them. */
export interface LinkCarrierLayers extends LinkLayers {
  tech: LinkTech;
  pci: number;
  channel: number;
}

/** "unchecked": this firmware's reply format was never seen, so the modem is not asked. "not_now": asked, or not on NSA. */
export type PathlossState = "ok" | "not_now" | "unchecked";

/** Modulation-and-coding index per direction; null when not reported. */
export interface LinkMcs {
  nr_dl: number | null;
  nr_ul: number | null;
  lte_ul: number | null;
}

/** The best 5G SSB beam of one NR cell the modem hears. */
export interface LinkBeam {
  pci: number;
  beam: number;
  rsrp: number;
  rsrq: number | null;
}

export interface LinkTxPower {
  lte: number | null;
  nr: number | null;
}

/** `full=1` only: timing-advance index (one step is about 78 m) and neighbour cells measured. */
export interface LinkLocation {
  lte_ta: number | null;
  neighbours: number;
}

export interface LinkSnapshot {
  at: number;
  rat: LinkRat;
  carriers: LinkCarrier[];
  antennas: { lte: LinkPortSet; nr: LinkPortSet };
  layers: { lte: LinkLayers | null; nr: LinkLayers | null };
  share: LinkShare[];
  mcs: LinkMcs;
  beams: LinkBeam[];
  tx_dbm: LinkTxPower;
  carrier_layers: LinkCarrierLayers[];
  /** Channel quality of the serving LTE cell, 0-15. */
  lte_cqi: number | null;
  /** Loss between the 5G tower and the antenna. */
  pathloss_db: number | null;
  pathloss: PathlossState;
}

interface LinkResponse extends Partial<LinkSnapshot> {
  success: boolean;
  error?: string;
  settings?: LinkSettings;
  location?: LinkLocation;
}

/** Lead-carrier share samples taken during the load test. */
export interface ShareStats {
  n: number;
  sum: number;
  min: number | null;
}
const EMPTY_SHARE: ShareStats = { n: 0, sum: 0, min: null };

const EMPTY_MCS: LinkMcs = { nr_dl: null, nr_ul: null, lte_ul: null };
const EMPTY_TX: LinkTxPower = { lte: null, nr: null };

/** Share of samples at 1, 2, 3 and 4 download streams. */
export type StreamTally = [number, number, number, number];
const EMPTY_TALLY: StreamTally = [0, 0, 0, 0];

/** The layers that carry the download: NR whenever 5G is up, LTE otherwise. */
export function downloadLayers(s: LinkSnapshot): LinkLayers | null {
  if (s.rat === "LTE") return s.layers.lte;
  if (s.rat === "NSA" || s.rat === "SA") return s.layers.nr;
  return null;
}

/** Share of the carrier that carries the download: NR whenever 5G is up, LTE otherwise. */
export function leadShare(s: LinkSnapshot): number | null {
  return (s.share.find((x) => x.tech === "NR") ?? s.share[0])?.share_pct ?? null;
}

/** PCI of the NR carrier in use, primary first. */
export function servingNrPci(s: LinkSnapshot): number | null {
  const nr = s.carriers.filter((c) => c.tech === "NR");
  return (nr.find((c) => c.role === "PCC") ?? nr[0])?.pci ?? null;
}

function servingBeamKey(s: LinkSnapshot): string | null {
  const pci = servingNrPci(s);
  const b = pci === null ? undefined : s.beams.find((x) => x.pci === pci);
  return b ? `${b.pci}:${b.beam}` : null;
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
  const [loadShare, setLoadShare] = useState<ShareStats>(EMPTY_SHARE);
  const [beamChanges, setBeamChanges] = useState(0);
  const lastBeamRef = useRef<string | null>(null);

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
        share: json.share ?? [],
        mcs: json.mcs ?? EMPTY_MCS,
        beams: json.beams ?? [],
        tx_dbm: json.tx_dbm ?? EMPTY_TX,
        carrier_layers: json.carrier_layers ?? [],
        lte_cqi: json.lte_cqi ?? null,
        pathloss_db: json.pathloss_db ?? null,
        pathloss: json.pathloss ?? "unchecked",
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
      const share = leadShare(snap);
      if (loadActiveRef.current && share !== null) {
        setLoadShare((st) => ({ n: st.n + 1, sum: st.sum + share, min: st.min === null ? share : Math.min(st.min, share) }));
      }
      const beam = servingBeamKey(snap);
      if (beam !== null) {
        if (lastBeamRef.current !== null && lastBeamRef.current !== beam) setBeamChanges((n) => n + 1);
        lastBeamRef.current = beam;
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
    setLoadShare(EMPTY_SHARE);
  }, []);
  const resetLoad = useCallback(() => {
    setLoad(EMPTY_TALLY);
    setLoadShare(EMPTY_SHARE);
  }, []);
  const resetBeamChanges = useCallback(() => setBeamChanges(0), []);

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
    loadShare,
    beamChanges,
    resetBeamChanges,
  };
}

const PATHLOSS_POLL_MS = 3000;

/** The 5G path loss alone, for Antenna Alignment: asked while the page is on screen, and not again where it is not checked. */
export function usePathloss(active: boolean): number | null {
  const [db, setDb] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let busy = false;
    const tick = async () => {
      if (stopped || busy || document.hidden) return;
      busy = true;
      let again = true;
      try {
        const res = await authFetch(`${CGI}?only=pathloss`);
        const json = (await res.json()) as Partial<LinkSnapshot>;
        if (!stopped) setDb(json.pathloss_db ?? null);
        again = json.pathloss === "ok" || json.pathloss === "not_now";
      } catch {
        if (!stopped) setDb(null);
      }
      busy = false;
      if (again && !stopped && !document.hidden) timer = setTimeout(tick, PATHLOSS_POLL_MS);
    };
    const onVisibility = () => {
      if (timer) clearTimeout(timer);
      if (!document.hidden) void tick();
    };
    void tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active]);
  return active ? db : null;
}

/** One `full=1` read on mount, for the operator-location card on the Tower Map. */
export function useLinkLocation() {
  const [location, setLocation] = useState<LinkLocation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await authFetch(`${CGI}?full=1`);
      const json = (await res.json()) as LinkResponse;
      if (!mountedRef.current) return;
      if (!json.success) {
        setError(json.error ?? "failed");
      } else {
        setLocation(json.location ?? { lte_ta: null, neighbours: 0 });
        setError(null);
      }
    } catch {
      if (mountedRef.current) setError("network");
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  return { location, error, isLoading, retry: load };
}
