// Is the line slowed? Pure verdicts from one saved measurement (and the earlier ones), no I/O.
// Every threshold is explained in docs/reference/throttle-check.md. A verdict that the numbers do not
// carry is "unclear" or "untested", never a guess.

export type ThrottleSource = "n" | "v"; // neutral server, video server

export interface ThrottleRun {
  s: ThrottleSource;
  mbps: number | null;
  bytes: number;
}

export interface ThrottleSplit {
  before_mbps: number | null;
  before_minutes: number;
  after_mbps: number | null;
  after_minutes: number;
  coverage_pct: number;
}

export interface ThrottlePlan {
  used_bytes: number;
  limit_bytes: number;
  cycle_start: number;
  /** Only once the plan is used up and Signal History has data. */
  split: ThrottleSplit | null;
}

export interface ThrottleEntry {
  t: number;
  runs: ThrottleRun[];
  /** Page to modem, without the mobile network. */
  lan_mbps: number | null;
  ambr_mbps: number | null;
  /** Rough, deliberately low estimate of what the radio could carry. */
  radio_mbps: number | null;
  /** Traffic Engine switched on during the test. */
  bypass: boolean;
  eth_mbps: number | null;
  /** Fifth fastest minute of the last 30 days. */
  best: { mbps: number; minutes: number } | null;
  plan: ThrottlePlan | null;
  video_listed: boolean;
  /** Share of the test data seen on the modem's cellular counter. */
  through_pct: number | null;
}

export type Verdict = "yes" | "no" | "unclear" | "untested";

export type VideoReason =
  | "slowed" | "same" | "fast_enough" | "gap" | "gap_fast" | "few_runs" | "too_slow" | "bypass"
  | "no_list" | "blocked" | "no_neutral" | "off_path";
export type CapReason =
  | "ambr" | "steady" | "varies" | "steady_unknown" | "mixed" | "one_server" | "servers_differ"
  | "local_link" | "bypass" | "wifi" | "few_runs" | "no_neutral" | "off_path";
export type PlanReason =
  | "slower" | "as_fast" | "between" | "thin" | "no_plan" | "not_over" | "no_neutral" | "off_path";

export interface VideoResult { verdict: Verdict; reason: VideoReason; video: number | null; neutral: number | null; ratio: number | null }
export interface CapResult {
  verdict: Verdict;
  reason: CapReason;
  low: number | null;
  high: number | null;
  /** What shows that the radio had more to give. */
  more: { kind: "history" | "radio"; mbps: number } | null;
}
export interface PlanResult {
  verdict: Verdict;
  reason: PlanReason;
  now: number | null;
  before: number | null;
  after: number | null;
  basis: "tests" | "history" | null;
}

/** Same bar as Verify on the Traffic Engine page: above it, streaming is not held back. */
export const VIDEO_SLOW_MBPS = 20;
/** Same factor as Verify, but as a median and backed by every round. */
export const VIDEO_GAP = 2;
export const VIDEO_GAP_EACH = 1.6;
export const VIDEO_SAME = 1.3;
export const VIDEO_FINE_MBPS = 60;
export const MIN_ROUNDS = 3;
export const MIN_LINE_MBPS = 5;
/** A shaper holds within a few percent; ordinary cells move more than this between runs. */
export const FLAT = 0.06;
export const MOVES = 0.25;
export const AMBR_LOW = 0.85;
export const AMBR_HIGH = 1.05;
export const BEST_FACTOR = 1.5;
export const RADIO_FACTOR = 3;
export const LAN_FACTOR = 1.5;
/** Below this the modem's own processor is not the limit, so a running bypass engine cannot fake a cap. */
export const CPU_SAFE_MBPS = 60;
export const THROUGH_MIN_PCT = 25;
export const PLAN_FACTOR = 2;
export const PLAN_AS_FAST = 0.8;
export const PLAN_AFTER_MAX = 0.6;
export const PLAN_MINUTES = 10;
export const PLAN_COVERAGE = 80;

export function median(v: number[]): number | null {
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function speeds(e: ThrottleEntry, s: ThrottleSource): number[] {
  return e.runs.flatMap((r) => (r.s === s && r.mbps !== null ? [r.mbps] : []));
}

const offPath = (e: ThrottleEntry) => e.through_pct !== null && e.through_pct < THROUGH_MIN_PCT;

/** Each video run against the neutral runs right before and after it, so a drifting signal cancels out. */
function rounds(e: ThrottleEntry): { ratio: number; low: number }[] {
  return e.runs.flatMap((r, i) => {
    if (r.s !== "v" || r.mbps === null) return [];
    const near = [e.runs[i - 1], e.runs[i + 1]].flatMap((x) => (x && x.s === "n" && x.mbps !== null ? [x.mbps] : []));
    if (near.length === 0) return [];
    const mean = near.reduce((a, b) => a + b, 0) / near.length;
    return [{ ratio: mean / r.mbps, low: Math.min(...near) / r.mbps }];
  });
}

export function judgeVideo(e: ThrottleEntry): VideoResult {
  const video = median(speeds(e, "v"));
  const neutral = median(speeds(e, "n"));
  const pairs = rounds(e);
  const ratio = median(pairs.map((p) => p.ratio));
  const out = (verdict: Verdict, reason: VideoReason): VideoResult => ({ verdict, reason, video, neutral, ratio });

  if (offPath(e)) return out("untested", "off_path");
  if (neutral === null) return out("untested", "no_neutral");
  if (!e.video_listed) return out("untested", "no_list");
  if (video === null) return out("untested", "blocked");
  if (ratio === null || pairs.length < MIN_ROUNDS) return out("unclear", "few_runs");
  if (neutral < MIN_LINE_MBPS) return out("unclear", "too_slow");
  if (ratio >= VIDEO_GAP && pairs.every((p) => p.low >= VIDEO_GAP_EACH)) {
    return video < VIDEO_SLOW_MBPS ? out("yes", "slowed") : out("unclear", "gap_fast");
  }
  const fine = ratio <= VIDEO_SAME ? "same" : ratio < VIDEO_GAP && video >= VIDEO_FINE_MBPS ? "fast_enough" : null;
  if (!fine) return out("unclear", "gap");
  // With the bypass on, an even result says nothing about the operator.
  return e.bypass ? out("unclear", "bypass") : out("no", fine);
}

export function judgeCap(e: ThrottleEntry): CapResult {
  const n = speeds(e, "n");
  const v = speeds(e, "v");
  const both = [...n, ...v];
  const mid = median(n);
  const spread = (x: number[]) => (Math.max(...x) - Math.min(...x)) / (median(x) as number);
  const out = (verdict: Verdict, reason: CapReason, more: CapResult["more"] = null, range = n): CapResult => ({
    verdict,
    reason,
    low: range.length ? Math.min(...range) : null,
    high: range.length ? Math.max(...range) : null,
    more,
  });

  if (offPath(e)) return out("untested", "off_path");
  if (mid === null) return out("untested", "no_neutral");
  if (n.length < MIN_ROUNDS) return out("unclear", "few_runs");
  if (spread(n) > FLAT) {
    // Most runs at one ceiling with a dip is not proof of a moving speed.
    const top = Math.max(...n);
    const atTop = n.filter((x) => x >= top * (1 - FLAT)).length;
    return spread(n) > MOVES && atTop * 2 <= n.length ? out("no", "varies") : out("unclear", "mixed");
  }
  if (v.length < 2) return out("unclear", "one_server");
  if (spread(both) > FLAT) return out("unclear", "servers_differ", null, both);
  if (e.eth_mbps !== null && mid >= e.eth_mbps * AMBR_LOW) return out("unclear", "local_link", null, both);
  if (e.bypass && mid >= CPU_SAFE_MBPS) return out("unclear", "bypass", null, both);
  if (e.ambr_mbps !== null && mid >= e.ambr_mbps * AMBR_LOW && mid <= e.ambr_mbps * AMBR_HIGH) {
    return out("yes", "ambr", null, both);
  }
  if (e.lan_mbps === null || e.lan_mbps < mid * LAN_FACTOR) return out("unclear", "wifi", null, both);
  if (e.best && e.best.mbps >= mid * BEST_FACTOR) return out("yes", "steady", { kind: "history", mbps: e.best.mbps }, both);
  if (e.radio_mbps !== null && e.radio_mbps >= mid * RADIO_FACTOR) {
    return out("yes", "steady", { kind: "radio", mbps: e.radio_mbps }, both);
  }
  return out("unclear", "steady_unknown", null, both);
}

const isOver = (p: ThrottlePlan) => p.used_bytes >= p.limit_bytes;

/** `all` is every kept result, in any order; only this billing cycle up to `e` counts. */
export function judgePlan(e: ThrottleEntry, all: ThrottleEntry[]): PlanResult {
  const now = median(speeds(e, "n"));
  let before: number | null = null;
  let after: number | null = null;
  let basis: PlanResult["basis"] = null;
  const out = (verdict: Verdict, reason: PlanReason): PlanResult => ({ verdict, reason, now, before, after, basis });

  if (!e.plan) return out("untested", "no_plan");
  if (!isOver(e.plan)) return out("untested", "not_over");
  if (offPath(e)) return out("untested", "off_path");
  if (now === null) return out("untested", "no_neutral");

  const start = e.plan.cycle_start;
  const past = all.filter((x) => x.t < e.t && x.plan?.cycle_start === start && !offPath(x));
  const mids = (over: boolean) =>
    past.flatMap((x) => {
      const m = x.plan && isOver(x.plan) === over ? median(speeds(x, "n")) : null;
      return m === null ? [] : [m];
    });
  const under = mids(false);
  if (under.length >= 2) {
    // The same test before and after the limit is the best comparison there is.
    basis = "tests";
    const b = median(under) as number;
    const overs = [...mids(true), now];
    before = b;
    after = median(overs);
    if (now >= b * PLAN_AS_FAST) return out("no", "as_fast");
    if (overs.length >= 2 && overs.every((x) => x <= b * PLAN_AFTER_MAX) && b >= (after as number) * PLAN_FACTOR) {
      return out("yes", "slower");
    }
    return out("unclear", "between");
  }

  const s = e.plan.split;
  if (!s || s.before_mbps === null || s.before_minutes < PLAN_MINUTES || s.coverage_pct < PLAN_COVERAGE) {
    return out("unclear", "thin");
  }
  basis = "history";
  before = s.before_mbps;
  after = s.after_mbps;
  // Ordinary use rarely fills the line, so the old speed is a lower bound: "no" also needs a fast line now.
  if (now >= CPU_SAFE_MBPS && now >= before * PLAN_AS_FAST) return out("no", "as_fast");
  if (after === null || s.after_minutes < PLAN_MINUTES) return out("unclear", "thin");
  if (before >= now * PLAN_FACTOR && after <= before * PLAN_AFTER_MAX) return out("yes", "slower");
  return out("unclear", "between");
}

const TDD = new Set(["B38", "B39", "B40", "B41", "B42", "B43", "B48", "n38", "n40", "n41", "n48", "n77", "n78", "n79"]);

/**
 * What the current carriers could carry at least: one stream, half the Shannon rate, 70 % of the time on
 * bands shared with upload. Kept low on purpose, because it is only used to say "the radio had more".
 */
export function radioEstimate(carriers: { band: string; bw_mhz: number | null; sinr: number | null }[]): number | null {
  let sum = 0;
  for (const c of carriers) {
    if (c.bw_mhz === null || c.sinr === null) continue;
    sum += c.bw_mhz * Math.min(Math.log2(1 + 10 ** (c.sinr / 10)), 7.4) * 0.5 * (TDD.has(c.band) ? 0.7 : 1);
  }
  return sum > 0 ? Math.round(sum * 10) / 10 : null;
}
