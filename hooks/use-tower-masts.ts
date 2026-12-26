"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import type { LatLon } from "@/lib/tower-geo";
import { pickRegion, type Mast, type MastRegion } from "@/lib/tower-osm";

// OpenStreetMap masts of Tower Map: one package per region, kept on the modem, refreshed at most weekly.
const CGI = "/cgi-bin/quecmanager/cellular/tower_osm.sh";
const REFRESH_S = 7 * 86_400;

interface Installed extends MastRegion {
  mcc: string[];
}

async function call(body?: Record<string, unknown>, query = ""): Promise<Record<string, unknown>> {
  const res = await authFetch(CGI + query, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  return (await res.json()) as Record<string, unknown>;
}

export interface UseTowerMasts {
  masts: Mast[];
  date: string | null;
  isLoading: boolean;
  /** CGI error slug of the last automatic or manual refresh. */
  error: string | null;
  refresh: () => Promise<boolean>;
}

const NONE: Mast[] = [];

/** Another part of a divided country (its parts end in -a, -b, ...) would fit this place. */
const outside = (r: MastRegion, p: LatLon | null) =>
  !!p && /-[ab]+$/.test(r.region) && (p.lon < r.bbox[0] || p.lon > r.bbox[2] || p.lat < r.bbox[1] || p.lat > r.bbox[3]);

/** `at` only picks the package of a divided country, here in the browser; it is sent nowhere. */
export function useTowerMasts(enabled: boolean, mcc: number | null, at: LatLon | null): UseTowerMasts {
  const [pkg, setPkg] = useState<{ mcc: number; region: MastRegion; sites: Mast[] } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Answers that belong to an earlier network are dropped.
  const run = useRef(0);
  const place = useRef(at);
  const shown = useRef("");
  useEffect(() => {
    place.current = at;
  });

  const load = useCallback(
    async (force: boolean): Promise<boolean> => {
      if (mcc === null) return false;
      const id = ++run.current;
      const current = () => run.current === id;
      const show = async (r: MastRegion) => {
        if (shown.current === `${r.region}|${r.sha256}`) return;
        const p = await call(undefined, `?region=${r.region}`);
        if (!Array.isArray(p.sites)) throw new Error("bad_package");
        if (!current()) return;
        shown.current = `${r.region}|${r.sha256}`;
        setPkg({ mcc, region: r, sites: p.sites as Mast[] });
      };
      setIsLoading(true);
      try {
        const st = await call();
        const mine = ((st.installed as Installed[]) ?? []).filter((r) => r.mcc.includes(String(mcc)));
        const have = pickRegion(mine, place.current);
        if (have) await show(have);
        if (!current()) return false;
        const covers = !!have && !outside(have, place.current);
        if (!force && have && covers && Date.now() / 1000 - Number(st.checked) < REFRESH_S) {
          setError(null);
          return true;
        }
        const cat = await call({ action: "catalog", mcc: String(mcc) });
        if (!cat.success) throw new Error(String(cat.error));
        const want = pickRegion((cat.regions as MastRegion[]) ?? [], place.current);
        if (!want) throw new Error("no_region");
        const up = await call({ action: "update", region: want.region });
        if (!up.success) throw new Error(String(up.error));
        if (current()) await show(want);
        if (current()) setError(null);
        return true;
      } catch (e) {
        if (current()) setError(e instanceof Error && /^[a-z_]+$/.test(e.message) ? e.message : "download_failed");
        return false;
      } finally {
        if (current()) setIsLoading(false);
      }
    },
    [mcc],
  );

  const wrongPart = pkg?.mcc === mcc && outside(pkg.region, at);
  useEffect(() => {
    if (!enabled || mcc === null) return;
    // setState happens after the first await of load(), apart from the busy flag.
    const t = setTimeout(() => void load(false), 0);
    return () => clearTimeout(t);
  }, [enabled, mcc, wrongPart, load]);

  const live = enabled && pkg?.mcc === mcc ? pkg : null;
  return { masts: live?.sites ?? NONE, date: live?.region.date ?? null, isLoading, error: enabled ? error : null, refresh: useCallback(() => load(true), [load]) };
}
