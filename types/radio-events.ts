// Answers of monitoring/radio_events.sh. null is "unknown", never zero. Shapes: docs/reference/radio-events.md.

export type RadioRange = "24h" | "7d" | "30d";
export type RadioView = "transitions" | "anchors" | "changes" | "recoveries";

/** One cell as the network numbers it. `mnc` keeps its zeros: "01" and "001" are two networks. */
export interface RadioCell {
  /** "246-01-1000001", or "246-01-n123" for a standalone 5G cell. */
  key: string;
  mcc: string;
  mnc: string;
  rat: "lte" | "nr";
  /** The whole cell number as text: a 5G one can exceed what a JS number holds safely in arithmetic. */
  cell: string;
  /** LTE only. A 5G cell number has no split that holds in every network. */
  enb: number | null;
  band: string | null;
}

interface RadioAnswer<V extends RadioView, R> {
  success: true;
  version: number;
  view: V;
  range: RadioRange;
  from: number;
  to: number;
  /** false: Signal history is switched off, so nothing new is noted. */
  enabled: boolean;
  /** Start of the stored history (epoch), null while there is none. */
  since: number | null;
  /** Minutes with a serving-cell reading, and those read often enough to see a cell change. */
  observed_minutes: number;
  close_minutes: number;
  /** Entries dropped because a day was full. */
  skipped: number;
  sample: number;
  total: number;
  limit: number;
  offset: number;
  rows: R[];
}

export interface RadioTransition {
  from: RadioCell;
  to: RadioCell;
  count: number;
  /** Changes with enough pings before and after. `lost` and `slow` are parts of this, not of `count`. */
  rated: number;
  lost: number;
  slow: number;
  /** Times the modem was back on `from` within 90 s. */
  quick_returns: number;
  last: number;
}
export interface RadioTransitions extends RadioAnswer<"transitions", RadioTransition> {
  rated: number;
  unknown: number;
  cells: { count: number; cell: RadioCell }[];
}

export interface RadioAnchor {
  cell: RadioCell;
  earfcn: number | null;
  /** false: the network mode was not known, so the share is only roughly comparable. */
  nsa_known: boolean;
  /** Minutes of active download on this cell, with or without 5G beside it. */
  minutes: number;
  sessions: number;
  pings: number;
  lost: number;
  last: number;
  nr: { band: string; arfcn: number | null; minutes: number }[];
  /** load 1 below 10 Mbit/s, 2 below 50, 3 above; part = local hour / 6 (0 night, 1 morning, 2 afternoon, 3 evening). */
  strata: { load: number; part: number; minutes: number; nr: Record<string, number> }[];
  /** Upper edge of the histogram step, so an approximate P95; `over`: above 1000 ms. null under 20 pings. */
  p95: { ms: number; over: boolean } | null;
  p95_count: number;
}
export interface RadioAnchors extends RadioAnswer<"anchors", RadioAnchor> {
  /** Active minutes under other allowed bands or another mode, left out of the rows. */
  other_settings_minutes: number;
}

export type RadioChangeKind = "cell" | "nr" | "chan" | "bw" | "ca_gone" | "near";
/**
 * subject / old / new by kind:
 *  cell     "246-01"                        | "246-01-1000001/B3"  | "246-01-2000002/B7"
 *  nr       LTE cell key                    | "N1/430000" (band/NR-ARFCN)  | "N78/640000"
 *  chan     cell key                        | "B3/1300" (band/EARFCN)      | "B3/1850"
 *  bw       "<cell key>/<PCC|SCC>/<band>/<channel>" | "100" (MHz)          | "80"
 *  ca_gone  LTE cell key                    | "B3+B7+N78"          | null
 *  near     "246-01"                        | null                 | "B7/3100/77" (band/channel/PCI)
 */
export interface RadioChange {
  id: string;
  detected: number;
  kind: RadioChangeKind;
  subject: string;
  old: string | null;
  new: string | null;
  first: number;
  last: number;
  /** Sessions that confirmed it (scans for `near`, sessions before it vanished for `ca_gone`). */
  count: number;
  days: number;
  /** Start of the history it was compared with. */
  compared_from: number;
}
export type RadioChanges = RadioAnswer<"changes", RadioChange>;

export interface RadioCamp {
  cell: RadioCell | null;
  mode: "LTE" | "5G-NSA" | "5G-SA" | null;
  nr_band: string | null;
}
export type RadioRecoveryReason = "ok" | "no_data" | "lost_again" | "band_changed" | "not_seen";
export type RadioActed =
  | "none" | "unknown" | "watchdog" | "restart" | "sim" | "failover" | "settings" | "radio" | "scan";
export interface RadioRecovery {
  /** Same start as the row in monitoring/outages.sh `recent`. */
  start: number;
  end: number;
  before: RadioCamp | null;
  /** The band the internet came back on; null unless it held for 30 s. */
  after: RadioCamp | null;
  reason: RadioRecoveryReason;
  /** What QManager or the user did to the radio around it. Only "none" counts as recovering by itself. */
  acted: RadioActed;
}
export interface RadioRecoveries extends RadioAnswer<"recoveries", RadioRecovery> {
  network: string | null;
  summary: {
    closed: number;
    rated: number;
    rated_lte: number;
    rated_sa: number;
    unknown: number;
    acted: number;
    other_network: number;
    minutes: number;
    /** "lte" is the main LTE band, also under 5G NSA; "sa" is standalone 5G. */
    bands: { mode: "lte" | "sa"; band: string; recoveries: number; minutes: number }[];
  };
}

export interface RadioAnswers {
  transitions: RadioTransitions;
  anchors: RadioAnchors;
  changes: RadioChanges;
  recoveries: RadioRecoveries;
}
