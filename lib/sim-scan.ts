// Decodes the raw SIM files returned by cellular/sim_scan.sh (3GPP TS 31.102). See docs/reference/sim-scan.md.

const bytes = (hex: string | undefined): number[] => (hex?.match(/../g) ?? []).map((h) => parseInt(h, 16));

/** Nibble-swapped PLMN (TS 24.008 §10.5.1.13) as MCC + MNC digits; null for an empty slot. */
export function decodePlmn(hex: string): string | null {
  if (hex.length < 6 || hex.startsWith("FFFFFF")) return null;
  const digits = hex[1] + hex[0] + hex[3] + hex[5] + hex[4] + (hex[2] === "F" ? "" : hex[2]);
  return /^\d{5,6}$/.test(digits) ? digits : null;
}

export interface SimNetwork {
  plmn: string;
  tech: string[];
}

/** PLMN list, with or without the two access-technology bytes. An empty slot is skipped, not an end mark. */
export function decodeNetworks(hex: string | undefined, withTech: boolean): SimNetwork[] {
  if (!hex) return [];
  const step = withTech ? 10 : 6;
  const out: SimNetwork[] = [];
  for (let i = 0; i + step <= hex.length; i += step) {
    const plmn = decodePlmn(hex.slice(i, i + 6));
    if (!plmn) continue;
    const tech: string[] = [];
    if (withTech) {
      const [a, b] = bytes(hex.slice(i + 6, i + 10));
      if (a & 0x08) tech.push("5G");
      if (a & 0x40) tech.push("4G");
      if (a & 0x80) tech.push("3G");
      if (b & 0x80) tech.push("2G");
    }
    const seen = out.find((n) => n.plmn === plmn);
    if (seen) seen.tech = [...new Set([...seen.tech, ...tech])];
    else out.push({ plmn, tech });
  }
  return out;
}

/** Numbers of the services switched on in a service table: service n is bit n-1. */
export const decodeServices = (hex: string | undefined): number[] =>
  bytes(hex).flatMap((b, i) => [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => (b >> bit) & 1).map((bit) => i * 8 + bit + 1));

/** Access classes set on the SIM; 0-9 are ordinary, 11-15 have priority. */
export function decodeAccessClasses(hex: string | undefined): number[] {
  const [hi, lo] = bytes(hex);
  if (hi === undefined || lo === undefined) return [];
  const v = (hi << 8) | lo;
  return Array.from({ length: 16 }, (_, n) => n).filter((n) => (v >> n) & 1);
}

const ascii = (b: number[]) => b.map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : "")).join("");

/** APNs in the control list: a count byte, then DD-tagged label-coded names (TS 23.003 §9.1). */
export function decodeApns(hex: string | undefined): string[] {
  const b = bytes(hex);
  const out: string[] = [];
  let i = 1;
  while (i + 1 < b.length && b[i] === 0xdd && out.length < b[0]) {
    const end = i + 2 + b[i + 1];
    const labels: string[] = [];
    for (let p = i + 2; p < end && p < b.length; p += b[p] + 1) labels.push(ascii(b.slice(p + 1, Math.min(end, p + 1 + b[p]))));
    out.push(labels.filter(Boolean).join("."));
    i = end;
  }
  return out;
}

/** Wi-Fi calling gateway: tag 80, length, address type (0 name, 1 IPv4, 2 IPv6), address. */
export function decodeEpdg(hex: string | undefined): string | null {
  const b = bytes(hex);
  if (b[0] !== 0x80 || !b[1] || b[1] === 0xff) return null;
  const v = b.slice(3, 2 + b[1]);
  if (b[2] === 0) return ascii(v) || null;
  if (b[2] === 1 && v.length === 4) return v.join(".");
  return null;
}

/** SMS centre from an SMS parameters record: the last 28 bytes are fixed, the address starts at the 14th. */
export function decodeSmsc(hex: string | undefined): string | null {
  const b = bytes(hex);
  const p = b.slice(-28);
  if (p.length < 28 || (p[0] & 0x02) !== 0) return null;
  const len = p[13];
  if (len < 2 || len > 11) return null;
  const digits = p
    .slice(15, 14 + len)
    .map((v) => `${v & 15}${v >> 4 === 15 ? "" : v >> 4}`)
    .join("");
  return /^\d+$/.test(digits) ? ((p[14] & 0x70) === 0x10 ? "+" : "") + digits : null;
}

/** An unused group code is all FF. */
export const decodeGroup = (hex: string | undefined): string | null => (!hex || /^F+$/.test(hex) ? null : hex.replace(/(FF)+$/, ""));

export interface ListDiff {
  added: string[];
  removed: string[];
}

export function diffLists(from: string[], to: string[]): ListDiff {
  return { added: to.filter((x) => !from.includes(x)), removed: from.filter((x) => !to.includes(x)) };
}
