// Geodesy for the Tower Map: spherical-earth math, accurate to well under 1% at the
// few-kilometre distances a serving cell sits at.

const R = 6371008.8; // mean earth radius, metres
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface LatLon {
  lat: number;
  lon: number;
}

/** Great-circle distance in metres. */
export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial true bearing from a to b, 0–360° clockwise from north. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** The point `distance` metres from `from` along true bearing `bearing`. */
export function destination(from: LatLon, bearing: number, distance: number): LatLon {
  const d = distance / R;
  const b = rad(bearing);
  const la1 = rad(from.lat);
  const lo1 = rad(from.lon);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 =
    lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return { lat: deg(la2), lon: ((deg(lo2) + 540) % 360) - 180 };
}

/**
 * Magnetic declination for Lithuania, about +7 to +9° east in 2026 (WMM).
 * A compass reads true bearing minus this.
 */
export const LT_DECLINATION_DEG = 8;

export function magneticBearing(trueBearing: number, declination = LT_DECLINATION_DEG): number {
  return (trueBearing - declination + 360) % 360;
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export function compassPoint(bearing: number): string {
  return COMPASS[Math.round(bearing / 22.5) % 16];
}

/** LTE timing advance is quantised in 16·Ts steps: one step is 78.125 m of one-way distance. */
export const LTE_TA_STEP_M = 78.125;

export interface TowerRow {
  /** "L" one LTE tower (eNB), "N" one 5G cell (`e` is its whole number, NCI) */
  r: "L" | "N";
  m: number;
  e: number;
  la: number;
  lo: number;
  /** sectors (cells) merged into this row */
  c: number;
  /** measurement samples */
  s: number;
  /** last update, epoch seconds */
  u: number;
  /** largest reported cell range, metres */
  g: number;
}

export interface TowerIndex {
  /** 2: a 5G row is one cell. Before that `e` was NCI/16384, a guess at the gNB, and such rows are not used. */
  v?: number;
  mcc: number;
  generated: string;
  built: number;
  towers: TowerRow[];
}

export type TowerRadio = "L" | "N";

/** Who placed a saved tower: absent = the user, by hand. A new provider adds its slug here and in tower_map.sh. */
export type OverrideSource = "unwired" | "import" | "osm";
export interface TowerOverride extends LatLon {
  src?: OverrideSource;
}

/** Key of a saved tower position. The radio is part of it: an eNB and a gNB can carry the same number. */
export const towerKey = (mcc: number, mnc: number, r: TowerRadio, id: number) => `${mcc}-${mnc}-${r}-${id}`;

/** Versions before eu.19 numbered 5G towers by a guess: the upper 22 of the 36 bits. A cell still finds a position saved so. */
export const oldGnb = (nci: number) => Math.floor(nci / 16384);
/** A 5G number of that kind, or a gNB from a list of the user's: whole cell numbers are far longer. */
export const isGnbNumber = (id: number) => id <= 4194303;

/** The keys a tower's saved position can stand under, the winning one first; one saved before v0.1.20-eu.16 has no radio. */
export function savedKeys(
  overrides: Record<string, TowerOverride> | undefined,
  mcc: number,
  mnc: number,
  r: TowerRadio,
  id: number,
): string[] {
  const keys = [towerKey(mcc, mnc, r, id), `${mcc}-${mnc}-${id}`];
  if (r === "N" && !isGnbNumber(id)) keys.push(towerKey(mcc, mnc, r, oldGnb(id)), `${mcc}-${mnc}-${oldGnb(id)}`);
  return keys.filter((k) => overrides?.[k]);
}

export function savedPosition(...where: Parameters<typeof savedKeys>): TowerOverride | undefined {
  const [k] = savedKeys(...where);
  return k ? where[0]?.[k] : undefined;
}

/** The saved list once `key` has taken over the entry that served both radios, as `settle` in tower_map.sh does it. */
export function settleOldKey(overrides: Record<string, TowerOverride>, key: string): Record<string, TowerOverride> {
  const old = key.replace(/-[LN]-/, "-");
  const rest = { ...overrides };
  const entry = rest[old];
  if (old === key || !entry) return rest;
  delete rest[old];
  // The 5G tower was touched first: the entry goes on as the 4G one of that number.
  if (key.includes("-N-")) rest[key.replace("-N-", "-L-")] ??= entry;
  return rest;
}

/** Largest numbers: an eNB has 20 bits, a 5G cell 36. */
const ENB_MAX = 1048575;
export const TOWER_ID_MAX: Record<TowerRadio, number> = { L: ENB_MAX, N: 68719476735 };

/** Parts of a saved key, the radio-less form included (`r` null). */
export function parseTowerKey(key: string): { mcc: number; mnc: number; r: TowerRadio | null; id: number } | null {
  const m = /^(\d{3})-(\d{1,3})-(?:([LN])-)?(\d{1,11})$/.exec(key);
  return m ? { mcc: Number(m[1]), mnc: Number(m[2]), r: (m[3] as TowerRadio) ?? null, id: Number(m[4]) } : null;
}

/** Distance check between where the database puts a tower and what timing advance measures. */
export function taAgreement(dbDistanceM: number, taDistanceM: number): "agrees" | "off" {
  // TA has one step of uncertainty plus multipath; beyond ~2 steps the position is suspect.
  return Math.abs(dbDistanceM - taDistanceM) <= Math.max(2 * LTE_TA_STEP_M, taDistanceM * 0.15)
    ? "agrees"
    : "off";
}

/** Middle of the country's towers (median): public data only, so it says nothing about the user. */
export function countryCentre(index: TowerIndex | null): LatLon | null {
  if (!index || index.towers.length === 0) return null;
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
  return { lat: mid(index.towers.map((t) => t.la)), lon: mid(index.towers.map((t) => t.lo)) };
}

/**
 * Link to CellMapper's map. PRIVACY: `tower` is a public position (database or OpenStreetMap) or null.
 * Never pass home, GPS or a position the user saved: the address goes to another company. Without a tower it opens on the country, or with no place at all.
 */
export function cellMapperUrl(mcc: number, mnc: number, nr: boolean, tower: LatLon | null, country: LatLon | null): string {
  const q = new URLSearchParams({ MCC: String(mcc), MNC: String(mnc), type: nr ? "NR" : "LTE" });
  const at = tower ?? country;
  if (at) {
    q.set("latitude", at.lat.toFixed(tower ? 5 : 1));
    q.set("longitude", at.lon.toFixed(tower ? 5 : 1));
    q.set("zoom", tower ? "15" : "7");
  }
  return `https://www.cellmapper.net/map?${q.toString()}`;
}

/**
 * The number a cell's position is kept under. LTE: the eNB (ECI = eNB·256 + cell). 5G: the whole cell number, since how
 * many of its bits name the station (22 to 32) is the operator's choice.
 */
export function towerIdFromCell(type: "L" | "N", cell: number): number {
  return type === "N" ? cell : Math.floor(cell / 256);
}
