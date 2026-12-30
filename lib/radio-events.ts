// Rules the pages apply to monitoring/radio_events.sh answers. Pure, tested in tests/regression.sh.
import type { RadioAnchor, RadioCell, RadioRecoveries, RadioTransition } from "@/types/radio-events";

/** Starting values; docs/reference/radio-events.md gives the reason for each. */
export const RADIO_RULES = {
  edgeMinRated: 10,
  edgeShare: 0.2,
  anchorMinMinutes: 30,
  anchorMinSessions: 3,
  /** Points of 5G share below which two anchors count as alike. */
  anchorMinGap: 10,
  bandMinRated: 5,
  bandMinRecoveries: 3,
  bandMinShare: 0.3,
} as const;

/** "few" under 10 rated changes; "lost" from 20 % with a lost ping; "slow" with any lost one or 20 % slow; else "clear". */
export type EdgeTone = "few" | "lost" | "slow" | "clear";
export function edgeTone(e: Pick<RadioTransition, "rated" | "lost" | "slow">): EdgeTone {
  if (e.rated < RADIO_RULES.edgeMinRated) return "few";
  if (e.lost / e.rated >= RADIO_RULES.edgeShare) return "lost";
  if (e.lost > 0 || e.slow / e.rated >= RADIO_RULES.edgeShare) return "slow";
  return "clear";
}

/** Sector part of an LTE cell number (the last 8 bits); null for 5G. */
export function cellSector(c: RadioCell): number | null {
  return c.rat === "lte" ? Number(c.cell) % 256 : null;
}

/** Every 5G band seen beside these anchors, by number. */
export function anchorBands(rows: RadioAnchor[]): string[] {
  return [...new Set(rows.flatMap((r) => r.nr.map((n) => n.band)))].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/** Minutes the modem reported `band` (null: any 5G band) while this cell was the anchor under load. */
export function anchorNrMinutes(row: RadioAnchor, band: string | null): number {
  return Math.min(row.minutes, row.nr.reduce((s, n) => (band === null || n.band === band ? s + n.minutes : s), 0));
}

/** The same as a share of the active minutes, 0-100. */
export function anchorShare(row: RadioAnchor, band: string | null): number | null {
  return row.minutes > 0 ? (anchorNrMinutes(row, band) / row.minutes) * 100 : null;
}

const lossPct = (r: RadioAnchor) => (r.pings > 0 ? (r.lost / r.pings) * 100 : 0);

export type AnchorVerdict =
  | { kind: "not_enough" }
  | { kind: "alike"; minutes: number }
  | {
      kind: "more";
      best: RadioAnchor;
      other: RadioAnchor;
      /** Shares under the same load and time of day, 0-100, and the minutes they rest on (of each cell at least). */
      bestShare: number;
      otherShare: number;
      minutes: number;
      /** What is worse on `best`; both sides are shown, there is no single score. */
      slower: boolean;
      lossier: boolean;
    };

/** Two cells under the same conditions: only the load and time of day both were seen in, weighted alike. */
function samePlace(a: RadioAnchor, b: RadioAnchor, band: string | null) {
  let weight = 0;
  let sa = 0;
  let sb = 0;
  for (const x of a.strata) {
    const y = b.strata.find((s) => s.load === x.load && s.part === x.part);
    if (!y || x.minutes <= 0 || y.minutes <= 0) continue;
    const w = Math.min(x.minutes, y.minutes);
    const nr = (s: typeof x) =>
      Math.min(s.minutes, Object.entries(s.nr).reduce((t, [k, v]) => (band === null || k === band ? t + v : t), 0)) / s.minutes;
    weight += w;
    sa += w * nr(x);
    sb += w * nr(y);
  }
  return weight > 0 ? { minutes: weight, a: (sa / weight) * 100, b: (sb / weight) * 100 } : null;
}

/** Which anchor shows the chosen 5G band more often. Says nothing before two cells have enough comparable minutes. */
export function compareAnchors(rows: RadioAnchor[], band: string | null): AnchorVerdict {
  const fit = rows
    .filter((r) => r.nsa_known && r.minutes >= RADIO_RULES.anchorMinMinutes && r.sessions >= RADIO_RULES.anchorMinSessions)
    .sort((a, b) => (anchorShare(b, band) ?? 0) - (anchorShare(a, band) ?? 0));
  let alike = 0;
  for (let i = 0; i < fit.length; i++) {
    for (let j = i + 1; j < fit.length; j++) {
      const s = samePlace(fit[i], fit[j], band);
      if (!s || s.minutes < RADIO_RULES.anchorMinMinutes) continue;
      if (Math.abs(s.a - s.b) < RADIO_RULES.anchorMinGap) {
        alike = Math.max(alike, s.minutes);
        continue;
      }
      const [best, other, bestShare, otherShare] = s.a > s.b ? [fit[i], fit[j], s.a, s.b] : [fit[j], fit[i], s.b, s.a];
      return {
        kind: "more", best, other, bestShare, otherShare, minutes: s.minutes,
        slower: !!best.p95 && !!other.p95 && (best.p95.ms > other.p95.ms || (best.p95.over && !other.p95.over)),
        lossier: lossPct(best) > lossPct(other) + 1,
      };
    }
  }
  return alike > 0 ? { kind: "alike", minutes: alike } : { kind: "not_enough" };
}

export interface BandRecovery {
  band: string;
  /** Outages that ended on it by themselves, out of `rated` in the same mode. */
  recoveries: number;
  rated: number;
  /** Share of the observed time on this network, 0-100; null without readings. */
  timeShare: number | null;
  /** Enough evidence to warn before the band is switched off. */
  warn: boolean;
}

/** What the outage history says about one band. `mode` "lte" is the main LTE band (also under 5G NSA), "sa" standalone 5G. */
export function bandRecovery(data: RadioRecoveries | null, mode: "lte" | "sa", bandNumber: number): BandRecovery | null {
  if (!data) return null;
  const s = data.summary;
  const band = `${mode === "sa" ? "N" : "B"}${bandNumber}`;
  const row = s.bands.find((b) => b.mode === mode && b.band === band);
  if (!row || row.recoveries === 0) return null;
  const rated = mode === "sa" ? s.rated_sa : s.rated_lte;
  return {
    band,
    recoveries: row.recoveries,
    rated,
    timeShare: s.minutes > 0 ? (row.minutes / s.minutes) * 100 : null,
    warn:
      rated >= RADIO_RULES.bandMinRated &&
      row.recoveries >= RADIO_RULES.bandMinRecoveries &&
      row.recoveries / rated >= RADIO_RULES.bandMinShare &&
      // Most outages could not be judged: the numbers stay, the advice does not.
      s.unknown * 2 <= s.closed,
  };
}
