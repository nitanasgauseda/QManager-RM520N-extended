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
const DMS = /(\d{1,2})°\s*([0-5]?\d)['′’]\s*([0-5]?\d(?:[.,]\d+)?)["″”]\s*([NS])[,+\s]+(\d{1,3})°\s*([0-5]?\d)['′’]\s*([0-5]?\d(?:[.,]\d+)?)["″”]\s*([EW])/i;
const PAIR = "(-?\\d{1,3}\\.\\d+),[\\s+]*(-?\\d{1,3}\\.\\d+)";
/** Places in a map link, the surest first: the pin, the place asked for, the way's end, and last the middle of the view. */
const LINKS = [
  /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
  new RegExp(`[?&](?:q|query|destination|daddr|coordinate)=(?:loc:)?[\\s+]*${PAIR}`),
  /[?&]q=loc:(-?\d{1,3}\.\d+)[\s+]+(-?\d{1,3}\.\d+)/,
  /[?&]mlat=(-?\d+\.\d+)&mlon=(-?\d+\.\d+)/,
  new RegExp(`/(?:place|search)/${PAIR}`),
  new RegExp(`/dir/[^@]*/${PAIR}(?=/|$)`),
  DMS,
  /[?&]latitude=(-?\d+\.\d+)&longitude=(-?\d+\.\d+)/,
  new RegExp(`[?&]ll=${PAIR}`),
  /@(-?\d+\.\d+),(-?\d+\.\d+)/,
  /#map=[\d.]+\/(-?\d+\.\d+)\/(-?\d+\.\d+)/,
];
/** Yandex writes longitude first. */
const YANDEX = [/[?&]whatshere\[point\]=(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&]pt=(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&]ll=(-?\d+\.\d+),(-?\d+\.\d+)/];

const num = (v: string) => Number(v.replace(",", "."));

function fromDms(d: RegExpExecArray): LatLon | null {
  const deg = (i: number) => (Number(d[i]) + Number(d[i + 1]) / 60 + num(d[i + 2]) / 3600) * (/[SW]/i.test(d[i + 3]) ? -1 : 1);
  return valid(deg(1), deg(5));
}

/** Coordinates as people copy them: "54.6872, 25.2797", 54°41'13.9"N 25°16'46.9"E, or a full map link. */
export function parseCoordinates(text: string): LatLon | null {
  let s = text.trim();
  if (/^https?:/i.test(s)) {
    try {
      s = decodeURIComponent(s);
    } catch {
      // A stray "%": read the link as it is.
    }
    if (/^https?:\/\/([a-z0-9-]+\.)*(yandex\.[a-z.]+|ya\.ru)\//i.test(s)) {
      for (const re of YANDEX) {
        const m = re.exec(s);
        if (m) return valid(Number(m[2]), Number(m[1]));
      }
      return null;
    }
    for (const re of LINKS) {
      const m = re.exec(s);
      if (m) return re === DMS ? fromDms(m) : valid(Number(m[1]), Number(m[2]));
    }
    return null;
  }
  const p = PLAIN.exec(s);
  if (p) {
    // A sign and a letter together say the same thing twice, or contradict each other.
    if ((p[2] && /^[+-]/.test(p[1])) || (p[4] && /^[+-]/.test(p[3]))) return null;
    return valid(num(p[1]) * (/s/i.test(p[2] ?? "") ? -1 : 1), num(p[3]) * (/w/i.test(p[4] ?? "") ? -1 : 1));
  }
  const d = DMS.exec(s);
  return d && d[0].length === s.length ? fromDms(d) : null;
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
  // Excel can start a file with "sep=;".
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^"?sep=.{1,2}$/i.test(l.trim()));
  // OpenCelliD's own export has no line of names.
  if (/^(LTE|NR|GSM|UMTS|CDMA),\d{3},\d+,/.test(lines[0] ?? "")) lines.unshift("radio,mcc,net,area,cell,unit,lon,lat");
  if (lines.length < 2) return [];
  const sep = [";", "\t", ","].find((c) => lines[0].includes(c)) ?? ",";
  const head = splitLine(lines[0], sep);
  return lines.slice(1).map((l) => {
    const v = splitLine(l, sep);
    // More fields than names, as with an unquoted decimal comma: nobody can tell which is which.
    if (v.length > head.length && !(head[0] === "radio" && head[7] === "lat")) return {};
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
    const r: TowerRadio | null = /^(L|4G|LTE)([ -]?(LTE|A|M|FDD|TDD))*$/.test(tech)
      ? "L"
      : /^(N|NR|NR5G|5G)([ -]?(NR|SA|NSA))*$/.test(tech)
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
    // A row that names a 4G and a 5G number at once gives only the 4G one.
    if (!tech && enb !== undefined && gnb !== undefined) skipped++;
    const k = towerKey(mcc, mnc, r, id);
    const s = sum.get(k) ?? { lat: 0, lon: 0, n: 0 };
    sum.set(k, { lat: s.lat + at.lat, lon: s.lon + at.lon, n: s.n + 1 });
  }
  const towers: Record<string, LatLon> = {};
  for (const [k, s] of sum) towers[k] = { lat: +(s.lat / s.n).toFixed(6), lon: +(s.lon / s.n).toFixed(6) };
  return { towers, skipped };
}
