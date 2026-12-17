import type { BadgeVariant } from "@/components/ui/badge";
import type { MaterialSymbolName } from "@/components/ui/material-symbol";
import type { MetricBarTone } from "@/components/ui/metric-bar";
import type { GnssFix, GnssInterferenceState } from "@/hooks/use-gnss";

// GPS family geometry and tone. Loaded, skeleton and error branches import their shells from here.

export const PAGE_SHELL = "@container/main flex flex-col gap-5 p-2";

/** Two cards per row on a wide column; both stretch to the row's height. */
export const GRID_ROW = "grid grid-cols-1 items-stretch gap-5 *:min-w-0 @5xl/main:grid-cols-12";
export const WIDE_CELL = "flex flex-col *:data-[slot=card]:h-full @5xl/main:col-span-7";
export const NARROW_CELL = "flex flex-col *:data-[slot=card]:h-full @5xl/main:col-span-5";

/** The anchor card. `rounded-hero`, 28px padding, one per surface. */
export const HERO_CARD =
  "@container/card flex flex-col gap-5 rounded-hero border-0 bg-surface py-7 shadow-[var(--shadow-whisper)]";
export const HERO_PAD = "px-7";

/** A peer card. `rounded-card`, 24px padding. */
export const PEER_CARD =
  "@container/card flex flex-col gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]";
export const CARD_PAD = "px-6";

export const HEAD = {
  ROW: "flex flex-wrap items-start justify-between gap-3",
  TEXT: "flex min-w-48 flex-1 flex-col gap-1",
  TITLE: "text-lg",
  DESCRIPTION: "text-on-surface-variant text-pretty",
} as const;

/** The body column; `flex-1` absorbs the slack when a row stretches the card. */
export const BODY = "flex min-h-0 flex-1 flex-col gap-4";

/** A labelled control row in the body: label left, control right. */
export const CONTROL_ROW = {
  ROOT: "flex min-h-[2.625rem] flex-wrap items-center justify-between gap-x-4 gap-y-2",
  LABEL: "text-[0.9375rem] font-semibold",
  CONTROL: "flex flex-none flex-wrap items-center gap-2",
} as const;

/** A draft toggle sitting in the CardFoot's left slot. */
export const FOOT_TOGGLE = {
  ROOT: "flex flex-wrap items-center gap-x-3 gap-y-2",
  LABEL: "text-on-surface text-[0.8125rem] font-semibold",
} as const;

/** Receipt rows: key left, value right, 40px pill. */
export const RECEIPT = {
  STACK: "flex flex-col gap-1.5",
  ROW: "flex h-10 items-center justify-between gap-4 rounded-pill bg-surface-container px-4",
  KEY: "flex min-w-0 items-center gap-1.5 text-on-surface-variant text-[0.8125rem] leading-5 font-semibold",
  VALUE: "flex min-w-0 items-center gap-1 truncate text-right text-[0.8125rem] leading-5 font-semibold tabular-nums",
  UNIT: "text-on-surface-variant text-xs font-medium",
} as const;

/** One quiet line of state copy. */
export const NOTE = "text-on-surface-variant text-[0.8125rem] leading-relaxed text-pretty";

/** The "No fix yet / indoors" consequence: visible, not behind a tip. */
export const CONSEQUENCE = "rounded-field bg-surface-container px-4 py-3 text-[0.8125rem] leading-relaxed text-pretty";

export const BADGE_GLYPH_SIZE = 12;
export const ACTION_GLYPH_SIZE = 18;
export const COPY_GLYPH_SIZE = 14;

/** Satellites: per-constellation tags, then one row per satellite with a neutral C/N0 bar. */
export const SATS = {
  TAGS: "flex flex-wrap items-center gap-1.5",
  TAG_COUNT: "tabular-nums font-semibold",
  LIST: "flex max-h-80 flex-col gap-1.5 overflow-y-auto pr-1",
  ROW: "grid h-6 grid-cols-[3.5rem_minmax(0,1fr)_3.25rem] items-center gap-3",
  ID: "text-on-surface-variant text-xs font-semibold tabular-nums",
  TRACK: "relative h-2 overflow-hidden rounded-pill bg-surface-container-high",
  FILL: "absolute inset-y-0 left-0 rounded-pill bg-on-surface-variant",
  VALUE: "text-right text-xs font-semibold tabular-nums",
  EMPTY: "flex flex-1 flex-col items-start justify-center gap-1 rounded-tile bg-surface-container px-4 py-5",
  EMPTY_TITLE: "text-[0.9375rem] font-semibold",
} as const;

/** C/N0 above this fills the bar; 50 dB-Hz is a strong open-sky reading. */
export const SNR_FULL_SCALE = 50;

/** Interference events: receipt rows, newest first, scrolling inside the card. */
export const EVENTS = {
  SECTION: "flex flex-col gap-2",
  HEAD: "flex min-h-[1.375rem] items-center px-1 text-on-surface-variant text-xs font-semibold",
  LIST: "flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-1",
  ROW: "flex min-h-12 items-center justify-between gap-4 rounded-field bg-surface-container px-4 py-2",
  TEXT: "flex min-w-0 flex-col gap-0.5",
  WHEN: "truncate text-[0.8125rem] font-semibold tabular-nums",
  CAPTION: "truncate text-on-surface-variant text-xs tabular-nums",
  EMPTY: "rounded-field bg-surface-container px-4 py-3 text-on-surface-variant text-[0.8125rem]",
} as const;

/** Location: action row, radius field and its error line. */
export const LOCATION = {
  ACTIONS: "flex flex-wrap items-center gap-2",
  FIELD_GROUP: "flex flex-col gap-1.5",
  FIELD_ERROR: "text-destructive-on-surface text-right text-xs",
} as const;

export const RADIUS = {
  FIELD: "w-28 tabular-nums",
  UNIT: "text-on-surface-variant text-[0.8125rem] font-medium",
} as const;

/** Track map: same footprint as the tower map, a step smaller inside a card. */
export const TRACK = {
  TOOLBAR: "flex flex-wrap items-center gap-2",
  DAY_SELECT: "w-44",
  MAP: "isolate z-0 h-[22rem] w-full overflow-hidden rounded-tile @3xl/main:h-[28rem]",
  LEGEND: "flex flex-wrap items-center gap-x-4 gap-y-1 text-on-surface-variant text-xs",
  LEGEND_ITEM: "inline-flex items-center gap-1.5",
  LEGEND_DOT: "size-2.5 rounded-pill",
  SUMMARY: "text-on-surface-variant text-xs tabular-nums",
} as const;

/** Map dot and legend fills by RSRP stop; literal strings so Tailwind generates them. */
export type TrackTone = Extract<MetricBarTone, `quality-${number}`> | "none";
export const TRACK_TONE: Record<TrackTone, { dot: string; stroke: string }> = {
  "quality-1": { dot: "bg-quality-1-bar", stroke: "stroke-quality-1-bar fill-quality-1-bar" },
  "quality-2": { dot: "bg-quality-2-bar", stroke: "stroke-quality-2-bar fill-quality-2-bar" },
  "quality-3": { dot: "bg-quality-3-bar", stroke: "stroke-quality-3-bar fill-quality-3-bar" },
  "quality-4": { dot: "bg-quality-4-bar", stroke: "stroke-quality-4-bar fill-quality-4-bar" },
  "quality-5": { dot: "bg-quality-5-bar", stroke: "stroke-quality-5-bar fill-quality-5-bar" },
  none: { dot: "bg-surface-container-high ring-1 ring-inset ring-tag-neutral-border", stroke: "stroke-on-surface-variant fill-surface-container-high" },
};

/** Skeleton slivers, worn inside the real row shells above. */
export const SKELETON = {
  CHIP: "h-[1.375rem] w-24 rounded-pill",
  CONTROL: "h-[2.625rem] w-40 rounded-pill",
  LABEL: "h-5 w-28 rounded-inline",
  VALUE: "h-5 w-20 rounded-inline",
  LINE: "h-5 w-full max-w-80 rounded-inline",
  TAG: "h-[1.375rem] w-16 rounded-pill",
  SAT_ID: "h-4 w-8 rounded-inline",
  SAT_BAR: "h-2 w-full rounded-pill",
  SAT_VALUE: "ml-auto h-4 w-8 rounded-inline",
  EVENT: "h-12 w-full rounded-field",
  ACTION: "h-[2.625rem] w-32 rounded-pill",
  MAP: "h-[22rem] w-full rounded-tile @3xl/main:h-[28rem]",
} as const;

/** The GPS card's fix chip; every state its own glyph. */
export const FIX_BADGE: Record<
  GnssFix | "starting",
  { variant: BadgeVariant; glyph: MaterialSymbolName; spin?: boolean }
> = {
  starting: { variant: "muted", glyph: "progress_activity", spin: true },
  none: { variant: "muted", glyph: "radar" },
  "2d": { variant: "success", glyph: "location_on" },
  "3d": { variant: "success", glyph: "my_location" },
};

/** The interference verdict; `unknown` reads as Learning while the baseline builds. */
export const INTERFERENCE_BADGE: Record<GnssInterferenceState, { variant: BadgeVariant; glyph: MaterialSymbolName }> = {
  ok: { variant: "success", glyph: "check_circle" },
  degraded: { variant: "warning", glyph: "warning" },
  jammed: { variant: "destructive", glyph: "signal_disconnected" },
  spoofed: { variant: "destructive", glyph: "error" },
  unknown: { variant: "muted", glyph: "history" },
};

/** The load-failed card body: verdict chip, then Retry. */
export const ERROR_BODY = "flex flex-col items-start gap-3";

/** What the operator knows: the map, its legend and the receipt rows under it. */
export const OPERATOR = {
  MAP: "isolate z-0 h-[20rem] w-full overflow-hidden rounded-tile @3xl/main:h-[26rem]",
  SPLIT: "grid gap-4 @4xl/card:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] @4xl/card:items-start",
  LEGEND: "flex flex-wrap items-center gap-x-4 gap-y-1 text-on-surface-variant text-xs",
  LEGEND_ITEM: "inline-flex items-center gap-1.5",
  LEGEND_DOT: "size-2.5 rounded-pill",
  LEGEND_RING: "size-2.5 rounded-pill border border-dashed border-on-surface-variant",
  LEGEND_AREA: "size-2.5 rounded-pill border border-primary bg-primary-container",
  EMPTY: "flex flex-col items-start gap-3 rounded-tile bg-surface-container px-4 py-5",
  EMPTY_TITLE: "text-[0.9375rem] font-semibold",
} as const;
