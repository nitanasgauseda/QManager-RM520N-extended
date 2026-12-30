"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import { settleOldKey, type LatLon, type OverrideSource, type TowerIndex, type TowerOverride } from "@/lib/tower-geo";
import type { MutationResult } from "@/types/mutation-result";

// Tower Map state: home position, saved tower corrections and the local OpenCelliD index.
const CGI = "/cgi-bin/quecmanager/cellular/tower_map.sh";

export interface TowerDbSummary {
  mcc: number;
  generated: string;
  /** "opencellid" (the user's own key, daily export) or "mirror" */
  source: string;
  built: number;
  towers: number;
}

export interface ScanCell {
  /** "LTE" or "NR5G" */
  type: string;
  mcc: number;
  mnc: number;
  /** Full cell identity (ECI / NCI), decimal */
  cell: number;
  pci: number;
  band: number;
  rsrp: number;
  provider: string;
}

export interface TowerMapState {
  home: LatLon | null;
  /** Saved tower positions: placed by hand, accepted from a lookup, or imported. */
  overrides: Record<string, TowerOverride>;
  databases: TowerDbSummary[];
  /** An OpenCelliD key is saved; the key itself never leaves the modem. */
  hasToken: boolean;
  /** An Unwired Labs key is saved. */
  hasUnwired: boolean;
  /** Some key to ask Unwired Labs with: its own, else the OpenCelliD one. */
  canLookup: boolean;
  /** The OpenStreetMap masts are shown. */
  masts: boolean;
  attribution: string;
  /** The last Cell Scanner sweep, kept across reboots. */
  scan: { at: number; cells: ScanCell[] } | null;
}

export interface TowerMutationResult extends MutationResult {
  /** CGI error slug, null on success or a transport failure. */
  code: string | null;
}

/** One cell to ask about: the serving one. */
export interface LookupCell {
  radio: "lte" | "nr";
  mcc: number;
  mnc: number;
  tac: number | null;
  cell: number;
  pci: number | null;
}

/** Where Unwired Labs puts a cell: the middle of where phones saw it, not the mast. */
export interface CellEstimate {
  at: LatLon;
  accuracyM: number | null;
}

async function post(body: Record<string, unknown>): Promise<TowerMutationResult & { json?: unknown }> {
  try {
    const res = await authFetch(CGI, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (json?.success) return { ok: true, error: null, code: null, json };
    return { ok: false, error: json?.detail ?? "failed", code: json?.error ?? null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed", code: null };
  }
}

export function useTowerMap(mcc: number | null) {
  const [state, setState] = useState<TowerMapState | null>(null);
  const [index, setIndex] = useState<TowerIndex | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const mounted = useRef(true);
  // Another network can take over while a request runs: its answer then belongs to no page.
  const wanted = useRef(mcc);
  useEffect(() => {
    wanted.current = mcc;
  }, [mcc]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadState = useCallback(async () => {
    try {
      const res = await authFetch(CGI);
      const json = await res.json();
      if (!mounted.current) return;
      if (!json?.success) throw new Error(json?.detail ?? "failed");
      setState({
        home: json.home ?? null,
        overrides: json.overrides ?? {},
        databases: json.databases ?? [],
        hasToken: json.has_token === true,
        hasUnwired: json.has_unwired === true,
        canLookup: json.can_lookup === true,
        masts: json.masts !== false,
        attribution: json.attribution ?? "",
        scan: json.scan && Array.isArray(json.scan.cells) ? json.scan : null,
      });
      setError(null);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "failed");
    } finally {
      if (mounted.current) setIsLoading(false);
    }
  }, []);

  const loadIndex = useCallback(async (m: number) => {
    try {
      const res = await authFetch(`${CGI}?towers=${m}`);
      const json = await res.json();
      if (!mounted.current || wanted.current !== m) return;
      const got = Array.isArray(json?.towers) ? (json as TowerIndex) : null;
      // An index from before eu.19 guessed its 5G towers. They come back with the next database update.
      if (got && (got.v ?? 1) < 2) got.towers = got.towers.filter((r) => r.r === "L");
      setIndex(got);
    } catch {
      if (mounted.current && wanted.current === m) setIndex(null);
    }
  }, []);

  useEffect(() => {
    // Initial fetch; setState happens after the await, never synchronously in the effect.
    void loadState();
  }, [loadState]);

  const hasDb = !!state?.databases.some((d) => d.mcc === mcc);
  useEffect(() => {
    if (mcc !== null && hasDb) void loadIndex(mcc);
  }, [mcc, hasDb, loadIndex]);

  const updateDb = useCallback(async (): Promise<TowerMutationResult> => {
    if (mcc === null) return { ok: false, error: "no_mcc", code: "invalid_mcc" };
    setIsUpdating(true);
    const r = await post({ action: "update_db", mcc: String(mcc) });
    if (r.ok) {
      await loadState();
      await loadIndex(mcc);
    }
    if (mounted.current) setIsUpdating(false);
    return r;
  }, [mcc, loadState, loadIndex]);

  const saveHome = useCallback(
    async (p: LatLon) => {
      const r = await post({ action: "save_home", lat: p.lat.toFixed(6), lon: p.lon.toFixed(6) });
      if (r.ok && mounted.current) setState((s) => (s ? { ...s, home: p } : s));
      return r;
    },
    [],
  );

  const setOverride = useCallback(async (key: string, p: LatLon, src?: OverrideSource) => {
    const r = await post({ action: "set_override", key, lat: p.lat.toFixed(6), lon: p.lon.toFixed(6), ...(src ? { src } : {}) });
    if (r.ok && mounted.current)
      setState((s) => (s ? { ...s, overrides: { ...settleOldKey(s.overrides, key), [key]: { ...p, ...(src ? { src } : {}) } } } : s));
    return r;
  }, []);

  const importTowers = useCallback(
    async (towers: Record<string, LatLon>): Promise<TowerMutationResult & { added: number; kept: number }> => {
      const { json, ...r } = await post({ action: "import_overrides", towers });
      const j = json as { added?: number; kept?: number } | undefined;
      if (r.ok) await loadState();
      return { ...r, added: j?.added ?? 0, kept: j?.kept ?? 0 };
    },
    [loadState],
  );

  const setMasts = useCallback(async (enabled: boolean) => {
    const r = await post({ action: "set_masts", enabled });
    if (r.ok && mounted.current) setState((s) => (s ? { ...s, masts: enabled } : s));
    return r;
  }, []);

  const clearImport = useCallback(async () => {
    const r = await post({ action: "clear_import" });
    if (r.ok) await loadState();
    return r;
  }, [loadState]);

  const clearOverride = useCallback(async (key: string) => {
    const r = await post({ action: "clear_override", key });
    if (r.ok && mounted.current)
      setState((s) => {
        if (!s) return s;
        const rest = settleOldKey(s.overrides, key);
        delete rest[key];
        return { ...s, overrides: rest };
      });
    return r;
  }, []);

  const saveToken = useCallback(async (token: string) => {
    const r = await post({ action: "save_token", token });
    if (r.ok && mounted.current) setState((s) => (s ? { ...s, hasToken: true, canLookup: true } : s));
    return r;
  }, []);

  const saveUnwired = useCallback(async (token: string) => {
    const r = await post({ action: "save_unwired", token });
    if (r.ok && mounted.current) setState((s) => (s ? { ...s, hasUnwired: true, canLookup: true } : s));
    return r;
  }, []);

  const clearUnwired = useCallback(async () => {
    const r = await post({ action: "clear_unwired" });
    if (r.ok && mounted.current) setState((s) => (s ? { ...s, hasUnwired: false, canLookup: s.hasToken } : s));
    return r;
  }, []);

  const lookupTower = useCallback(
    async (c: LookupCell): Promise<TowerMutationResult & { estimate: CellEstimate | null }> => {
      const { json, ...r } = await post({ action: "lookup_tower", ...c });
      const j = json as { lat?: number; lon?: number; accuracy?: number | null } | undefined;
      const estimate =
        r.ok && typeof j?.lat === "number" && typeof j.lon === "number"
          ? { at: { lat: j.lat, lon: j.lon }, accuracyM: j.accuracy ?? null }
          : null;
      return { ...r, estimate };
    },
    [],
  );

  const clearToken = useCallback(async () => {
    const r = await post({ action: "clear_token" });
    if (r.ok && mounted.current) setState((s) => (s ? { ...s, hasToken: false, canLookup: s.hasUnwired } : s));
    return r;
  }, []);

  return {
    state,
    index: index && index.mcc === mcc ? index : null,
    isLoading,
    error,
    isUpdating,
    hasDb,
    refresh: loadState,
    updateDb,
    saveHome,
    setOverride,
    clearOverride,
    importTowers,
    clearImport,
    setMasts,
    saveToken,
    clearToken,
    saveUnwired,
    clearUnwired,
    lookupTower,
  };
}

export type UseTowerMapReturn = ReturnType<typeof useTowerMap>;
