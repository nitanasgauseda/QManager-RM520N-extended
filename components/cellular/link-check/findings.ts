import { ANTENNA_PORTS } from "@/types/modem-status";
import type { LinkSettings, LinkSnapshot, ShareStats, StreamTally } from "@/hooks/use-link-check";

import type { FindingKind } from "./shapes";

/** A port this many dB under the best reporting port is called weak. */
export const WEAK_GAP_DB = 10;
const SINR_LIMIT_DB = 10;
const SINR_CLEAN_DB = 15;
const RSRQ_BUSY_DB = -15;
/** Load-test samples needed before the "mostly 2 streams" finding may fire. */
const SPREAD_MIN_SAMPLES = 5;
/** Average lead-carrier share under load below this: the cell is shared with many users. */
export const SHARE_LOW_PCT = 30;
/** Transmit power at or above this: the modem is near its 23 dBm ceiling. */
export const TX_HIGH_DBM = 20;

export type PortHealth = "ok" | "weak" | "silent" | "idle";

export interface Finding {
  kind: FindingKind;
  /** i18n key under `link_check.findings.text`. */
  text: string;
  params?: Record<string, string | number>;
}

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Weak = more than WEAK_GAP_DB under the best port; silent = no reading while another port reports.
 * `silentIsNormal` keeps NSA's LTE leg, which uses two ports by design, from being flagged.
 */
export function portHealth(rsrp: (number | null)[] | null, silentIsNormal = false): PortHealth[] {
  const values = ANTENNA_PORTS.map((_, i) => rsrp?.[i] ?? null);
  const reported = values.filter(isNum);
  if (reported.length === 0) return values.map(() => "idle");
  const best = Math.max(...reported);
  return values.map((v) => {
    if (!isNum(v)) return silentIsNormal ? "idle" : "silent";
    return best - v > WEAK_GAP_DB ? "weak" : "ok";
  });
}

/** Which radio's ports carry the download, and whether its silent ports are normal. */
export function antennaFocus(s: LinkSnapshot): "nr" | "lte" | null {
  if (s.rat === "LTE") return "lte";
  if (s.rat === "NSA" || s.rat === "SA") return "nr";
  return null;
}

/** SINR of the carrier that carries the download, or the best port when no carrier reports it. */
export function leadSinr(s: LinkSnapshot): number | null {
  const tech = s.rat === "LTE" ? "LTE" : "NR";
  const carriers = s.carriers.filter((c) => c.tech === tech);
  const pcc = carriers.find((c) => c.role === "PCC" && isNum(c.sinr));
  const any = pcc ?? carriers.find((c) => isNum(c.sinr));
  if (any && isNum(any.sinr)) return any.sinr;
  const ports = (tech === "NR" ? s.antennas.nr.sinr : s.antennas.lte.sinr) ?? [];
  const reported = ports.filter(isNum);
  return reported.length ? Math.max(...reported) : null;
}

const SETTING_KEYS = ["lte_ca", "nr_ca", "nr_4x4", "ul_256qam"] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export function computeFindings(
  s: LinkSnapshot,
  settings: LinkSettings | null,
  loadTally: StreamTally,
  loadShare: ShareStats,
): Finding[] {
  const out: Finding[] = [];
  const sinr = leadSinr(s);

  if (isNum(sinr) && sinr < SINR_LIMIT_DB) {
    out.push({ kind: "signal", text: "signal", params: { sinr: Math.round(sinr) } });
  }

  const focus = antennaFocus(s);
  if (focus) {
    const rsrp = s.antennas[focus].rsrp;
    const health = portHealth(rsrp);
    const reported = (rsrp ?? []).filter(isNum);
    const best = reported.length ? Math.max(...reported) : null;
    health.forEach((h, i) => {
      const port = ANTENNA_PORTS[i].name;
      const v = rsrp?.[i] ?? null;
      if (h === "silent") out.push({ kind: "silent", text: "silent", params: { port } });
      if (h === "weak" && isNum(v) && best !== null) {
        out.push({ kind: "antenna", text: "weak", params: { port, gap: Math.round(best - v) } });
      }
    });
  }

  const loadTotal = loadTally.reduce((a, b) => a + b, 0);
  if (loadTotal >= SPREAD_MIN_SAMPLES && loadTally[1] / loadTotal >= 0.5 && isNum(sinr) && sinr >= SINR_CLEAN_DB) {
    out.push({ kind: "spread", text: "spread" });
  }

  const pcc = s.carriers.find((c) => c.role === "PCC");
  if (pcc && isNum(pcc.rsrq) && pcc.rsrq <= RSRQ_BUSY_DB) {
    out.push({ kind: "busy", text: "busy", params: { rsrq: pcc.rsrq } });
  }

  if (loadShare.n >= SPREAD_MIN_SAMPLES) {
    const avg = Math.round(loadShare.sum / loadShare.n);
    if (avg < SHARE_LOW_PCT) out.push({ kind: "shared", text: "shared", params: { pct: avg } });
  }

  // LTE only: the 5G transmit-power report read a constant 23 on a live NSA modem, so it is not trusted here.
  const tx = s.tx_dbm?.lte ?? null;
  if (isNum(tx) && tx >= TX_HIGH_DBM) {
    out.push({ kind: "uplink", text: "uplink", params: { dbm: tx } });
  }

  if (settings) {
    for (const key of SETTING_KEYS) {
      if (settings[key] === false) out.push({ kind: "setting", text: `setting_${key}` });
    }
  }

  if (out.length === 0) out.push({ kind: "clear", text: "clear" });
  return out;
}
