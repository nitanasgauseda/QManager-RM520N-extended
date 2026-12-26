// Masts from OpenStreetMap: which one, if any, is the tower the modem is on.
// The nearest mast is NOT the answer: measured on Hungary, where eNB numbers are mapped, it is the right one in about
// a third of the cases and among the five nearest in three quarters. So only a stated eNB number moves the tower by
// itself; everything else is an offer the user confirms. See docs/reference/tower-osm.md.

import { distanceM, LTE_TA_STEP_M, taAgreement, type LatLon } from "@/lib/tower-geo";

export interface Mast extends LatLon {
  /** n / w / r and the OpenStreetMap id */
  osm: string;
  /** "centre": worked out from the outline of a building or area */
  geometry: "point" | "centre";
  bindings: { mcc: string; mnc: string; rat: string; kind: string; id: string; dup?: boolean }[];
  op?: string;
  kind?: string;
  /** A communication tower nobody tagged as mobile. */
  maybe?: boolean;
}

export interface ServingNetwork {
  /** Strings: "01" and "001" are two networks. */
  mcc: string;
  mnc: string;
}

export interface MastCandidate {
  mast: Mast;
  /** metres from the database position; null when there is none */
  fromEstimate: number | null;
  /** Fits the distance the modem measured; null when that cannot be told. */
  fitsTa: boolean | null;
}

export interface MastMatch {
  mast: Mast;
  fromEstimate: number | null;
  /** The number names one mast, but other facts speak against it: then it is only shown, not used. */
  conflict: "several" | "far" | null;
}

const NEAR_M = 3000;
/** In Hungary nine of ten database positions lie within this of the mapped mast. */
const FAR_M = 5000;
export const MAX_CANDIDATES = 5;

/** The mast that carries this LTE number. 5G numbers are never matched: their length is not known. */
export function matchMast(
  masts: Mast[],
  net: ServingNetwork | null,
  enb: number | null,
  estimate: LatLon | null,
  home: LatLon | null,
  taM: number | null,
): MastMatch | null {
  if (!net || enb === null) return null;
  const id = String(enb);
  const hits = masts.filter((m) => m.bindings.some((b) => b.rat === "L" && b.kind === "enb" && b.id === id && b.mcc === net.mcc && b.mnc === net.mnc));
  if (hits.length === 0) return null;
  const mast = hits[0];
  const fromEstimate = estimate ? distanceM(estimate, mast) : null;
  const dup = mast.bindings.some((b) => b.id === id && b.dup) || hits.some((h) => distanceM(h, mast) > 100);
  const fits = (p: LatLon) => (home && taM !== null ? taAgreement(distanceM(home, p), taM) === "agrees" : null);
  const far =
    fromEstimate === null
      ? fits(mast) === false
      : (fromEstimate > FAR_M && fits(mast) !== true) || (fits(mast) === false && fits(estimate!) === true);
  return { mast, fromEstimate, conflict: dup ? "several" : far ? "far" : null };
}

const word = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Masts worth checking, best first: around the database position, or, without one, on the ring the modem measured
 * around home. Sorting only; the choice is the user's.
 */
export function mastCandidates(
  masts: Mast[],
  estimate: LatLon | null,
  home: LatLon | null,
  taM: number | null,
  carrier: string,
): MastCandidate[] {
  const ring = home && taM !== null ? Math.max(2 * LTE_TA_STEP_M, taM * 0.15) : null;
  const brand = word(carrier)[0];
  const list: (MastCandidate & { score: number })[] = [];
  for (const mast of masts) {
    const fromEstimate = estimate ? distanceM(estimate, mast) : null;
    const offRing = ring !== null ? Math.abs(distanceM(home!, mast) - taM!) : null;
    const fitsTa = offRing !== null ? offRing <= ring! : null;
    if (fromEstimate !== null ? fromEstimate > NEAR_M : !fitsTa) continue;
    // Another owner's name is no proof against a mast: owners rent masts out. It only goes further down.
    const own = mast.op && brand ? word(mast.op).includes(brand) : null;
    const score = (fitsTa === false ? 4 : 0) + (mast.maybe ? 1 : 0) + (own === true ? -2 : own === false ? 1 : 0) + (fromEstimate ?? offRing ?? 0) / NEAR_M;
    list.push({ mast, fromEstimate, fitsTa, score });
  }
  list.sort((a, b) => a.score - b.score);
  // Several objects of one site are one place to look at.
  const out: MastCandidate[] = [];
  for (const c of list) {
    if (out.length === MAX_CANDIDATES) break;
    if (!out.some((o) => distanceM(o.mast, c.mast) < 40)) out.push({ mast: c.mast, fromEstimate: c.fromEstimate, fitsTa: c.fitsTa });
  }
  return out;
}

export interface MastRegion {
  region: string;
  bbox: [number, number, number, number];
  date: string;
  sites: number;
  sha256: string;
}

/** The package for a place: the one that holds it, else the nearest; without a place, the first. */
export function pickRegion<T extends MastRegion>(regions: T[], at: LatLon | null): T | null {
  if (!at || regions.length < 2) return regions[0] ?? null;
  const off = ({ bbox: [w, s, e, n] }: T) =>
    Math.hypot(Math.max(w - at.lon, 0, at.lon - e) * Math.cos((at.lat * Math.PI) / 180), Math.max(s - at.lat, 0, at.lat - n));
  return regions.reduce((a, b) => (off(b) < off(a) ? b : a));
}
