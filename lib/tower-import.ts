// The user's own tower positions: pasted coordinates, and CSV or JSON files. All of it runs in the browser;
// the modem only receives the finished list.

import { TOWER_ID_MAX, towerIdFromCell, towerKey, type LatLon, type TowerRadio } from "@/lib/tower-geo";

/** Saved positions the modem keeps in all (tower_map.sh holds the same limit). */
export const MAX_SAVED_TOWERS = 500;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function valid(lat: number, lon: number): LatLon | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return lat === 0 && lon === 0 ? null : { lat, lon };
}

const DEC = "([+-]?\\d{1,3}[.,]\\d{2,})";
const PLAIN = new RegExp(`^\\(?\\s*${DEC}\\s*°?\\s*([NS])?\\s*[,;\\s]\\s*${DEC}\\s*°?\\s*([EW])?\\s*\\)?$`, "i");
const DMS = /^(\d{1,2})°\s*(\d{1,2})['′’]\s*([\d.,]+)["″”]\s*([NS])[,\s]+(\d{1,3})°\s*(\d{1,2})['′’]\s*([\d.,]+)["″”]\s*([EW])$/i;
/** In a map link the pin (!3d…!4d…) says more than the middle of the view (@…). */
const LINKS = [
  /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
  /[?&](?:q|query|ll|destination)=(?:loc:)?(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
  /[?&]mlat=(-?\d+\.\d+)&mlon=(-?\d+\.\d+)/,
  /@(-?\d+\.\d+),(-?\d+\.\d+)/,
  /#map=[\d.]+\/(-?\d+\.\d+)\/(-?\d+\.\d+)/,
];

/** Coordinates as people copy them: "54.6872, 25.2797", 54°41'13.9"N 25°16'46.9"E, or a full map link. */
export function parseCoordinates(text: string): LatLon | null {
  let s = text.trim();
  if (/^https?:/i.test(s)) {
    try {
      s = decodeURIComponent(s);
    } catch {
      // A stray "%": read the link as it is.
    }
    for (const re of LINKS) {
      const m = re.exec(s);
      if (m) return valid(Number(m[1]), Number(m[2]));
    }
    return null;
  }
  const num = (v: string) => Number(v.replace(",", "."));
  const sign = (h: string | undefined) => (h && /[SW]/i.test(h) ? -1 : 1);
  const p = PLAIN.exec(s);
  if (p) return valid(num(p[1]) * sign(p[2]), num(p[3]) * sign(p[4]));
  const d = DMS.exec(s);
  if (!d) return null;
  const deg = (a: string, b: string, c: string) => Number(a) + Number(b) / 60 + num(c) / 3600;
  return valid(deg(d[1], d[2], d[3]) * sign(d[4]), deg(d[5], d[6], d[7]) * sign(d[8]));
}

export interface TowerImport {
  towers: Record<string, LatLon>;
  /** Rows that name no LTE or 5G tower with a position. */
  skipped: number;
}

const COLUMNS = {
  radio: ["radio", "rat", "type", "tech", "technology"],
  mcc: ["mcc"],
  mnc: ["mnc", "net"],
  enb: ["enb", "enodeb", "enb_id", "enodeb_id", "enbid"],
  gnb: ["gnb", "gnodeb", "gnb_id", "gnodeb_id", "gnbid"],
  cell: ["cell", "cellid", "cell_id", "cid", "eci", "nci"],
  lat: ["lat", "latitude"],
  lon: ["lon", "lng", "long", "longitude"],
};

/** One line of CSV, quotes respected. */
function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === sep && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

function csvRows(text: string): Record<string, unknown>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const sep = [";", "\t", ","].find((c) => lines[0].includes(c)) ?? ",";
  const head = splitLine(lines[0], sep);
  return lines.slice(1).map((l) => {
    const v = splitLine(l, sep);
    return Object.fromEntries(head.map((h, i) => [h, v[i]]));
  });
}

function jsonRows(text: string): Record<string, unknown>[] | null {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  const list = Array.isArray(j) ? j : j && typeof j === "object" ? Object.values(j).find(Array.isArray) : null;
  return Array.isArray(list) ? list.filter((r) => r && typeof r === "object") : [];
}

/** A number written with "." or ","; an empty field is not a zero. */
function toNumber(v: unknown): number {
  if (typeof v === "number") return v;
  return typeof v === "string" && v.trim() ? Number(v.trim().replace(",", ".")) : NaN;
}

/** Towers of a CSV (first line: column names) or JSON file. Several rows of one tower are averaged. */
export function parseTowerFile(raw: string): TowerImport {
  const text = raw.replace(/^\uFEFF/, "");
  const rows = /^\s*[[{]/.test(text) ? (jsonRows(text) ?? []) : csvRows(text);
  const sum = new Map<string, { lat: number; lon: number; n: number }>();
  let skipped = 0;
  for (const row of rows) {
    const low = new Map(Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v]));
    const get = (c: keyof typeof COLUMNS) => {
      for (const name of COLUMNS[c]) {
        const v = low.get(name);
        if (v !== undefined && v !== null && v !== "") return v;
      }
      return undefined;
    };
    const tech = String(get("radio") ?? "").trim().toUpperCase();
    const enb = get("enb");
    const gnb = get("gnb");
    const r: TowerRadio | null = /^(LTE|4G|L)$/.test(tech)
      ? "L"
      : /^(NR|NR5G|5G|N)$/.test(tech)
        ? "N"
        : tech
          ? null
          : enb !== undefined
            ? "L"
            : gnb !== undefined
              ? "N"
              : null;
    // One "enb" column can hold both kinds when the file has a radio column.
    const node = toNumber((r === "N" ? (gnb ?? enb) : enb) ?? NaN);
    const cell = toNumber(get("cell"));
    const id = r === null ? NaN : Number.isInteger(node) ? node : Number.isInteger(cell) ? towerIdFromCell(r, cell) : NaN;
    const mcc = toNumber(get("mcc"));
    const mnc = toNumber(get("mnc"));
    const at = valid(toNumber(get("lat")), toNumber(get("lon")));
    if (
      r === null || !at || !(id > 0 && id <= TOWER_ID_MAX[r]) ||
      !Number.isInteger(mcc) || mcc < 200 || mcc > 799 || !Number.isInteger(mnc) || mnc < 0 || mnc > 999
    ) {
      skipped++;
      continue;
    }
    const k = towerKey(mcc, mnc, r, id);
    const s = sum.get(k) ?? { lat: 0, lon: 0, n: 0 };
    sum.set(k, { lat: s.lat + at.lat, lon: s.lon + at.lon, n: s.n + 1 });
  }
  const towers: Record<string, LatLon> = {};
  for (const [k, s] of sum) towers[k] = { lat: +(s.lat / s.n).toFixed(6), lon: +(s.lon / s.n).toFixed(6) };
  return { towers, skipped };
}
