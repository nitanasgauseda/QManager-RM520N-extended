// Link Check: geometry and tone contract, imported by the cards AND the skeleton.
// Never interpolate a class; container queries only (see antenna-alignment/shapes.ts).

import type { MaterialSymbolName } from "@/components/ui/material-symbol";

export const KEY_LABEL =
  "shrink-0 text-xs font-semibold uppercase tracking-[0.09em] text-on-surface-variant";

// Page -----------------------------------------------------------------------

export const PAGE_SHELL = "@container/main flex flex-col gap-5 p-2";
/** Two cards per row on a wide surface; each cell stretches so a row shares one height. */
export const ROW = "grid grid-cols-1 gap-5 *:min-w-0 @5xl/main:grid-cols-12";
export const WIDE_CELL = "flex flex-col @5xl/main:col-span-7";
export const NARROW_CELL = "flex flex-col @5xl/main:col-span-5";

// Cards ----------------------------------------------------------------------

export const HERO_SHELL =
  "@container/card h-full gap-5 rounded-hero border-0 bg-surface px-7 py-6 shadow-[var(--shadow-whisper)]";
export const CARD_SHELL =
  "@container/card h-full gap-5 rounded-card border-0 bg-surface px-6 py-6 shadow-[var(--shadow-whisper)]";
export const CARD_HEADER = "gap-1 px-0";
export const CARD_TITLE = "min-w-0 text-lg font-semibold";
export const CARD_DESCRIPTION = "min-w-0 text-sm leading-relaxed text-pretty";
/** `flex-1`: the one region per card that absorbs row slack. */
export const CARD_CONTENT = "flex flex-1 flex-col gap-4 px-0";

// Hero: download streams -------------------------------------------------------

export const STREAMS = {
  READOUT: "flex h-[52px] items-end gap-3",
  NUMERAL: "text-[52px] font-semibold leading-none tabular-nums",
  OF: "pb-1 text-lg font-semibold text-on-surface-variant tabular-nums",
  CAPTION: "min-h-5 text-sm text-on-surface-variant text-pretty",
  /** Session and load tallies side by side once the card is wide enough. */
  TALLIES: "grid grid-cols-1 gap-4 @xl/card:grid-cols-2",
  TALLY: "flex flex-col gap-2 rounded-tile bg-surface-container px-4 py-3.5",
  TALLY_HEAD: "flex h-8 items-center justify-between gap-2",
  TALLY_ROW: "grid h-5 grid-cols-[1.25rem_1fr_3rem] items-center gap-3",
  TALLY_KEY: "text-[13px]/5 font-semibold tabular-nums",
  TALLY_TRACK: "h-2 w-full overflow-hidden rounded-pill bg-surface-container-high",
  /** MIMO is the spatial axis (DESIGN.md > Spatial). Width is static: no layout transition. */
  TALLY_FILL: "h-full rounded-pill bg-spatial",
  TALLY_VALUE: "text-right text-[13px]/5 font-semibold tabular-nums",
  TALLY_EMPTY: "flex h-[5.75rem] items-center text-sm text-on-surface-variant text-pretty",
  NOTE: "text-xs text-on-surface-variant text-pretty",
} as const;

// Antennas ---------------------------------------------------------------------

export const PORTS = {
  SECTION: "flex flex-col gap-2",
  SECTION_HEAD: "flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1",
  NOTE: "text-xs text-on-surface-variant",
  STACK: "flex flex-col gap-2",
  /** Name column, then RSRP and SINR; the metrics drop under the name on a narrow card. */
  ROW: "grid grid-cols-2 items-center gap-x-4 gap-y-2 rounded-tile bg-surface-container px-4 py-3 @lg/card:grid-cols-[9.5rem_1fr_1fr]",
  NAME_CELL: "col-span-2 flex min-w-0 flex-col gap-1 @lg/card:col-span-1",
  NAME: "min-w-0 truncate text-sm font-semibold",
  NAME_LINE: "flex h-[1.375rem] min-w-0 items-center gap-1.5",
  RX: "inline-flex shrink-0 items-center rounded-pill bg-surface-container-high px-2 py-0.5 text-xs font-semibold uppercase tracking-[0.09em] text-on-surface-variant",
  METRIC: "flex min-w-0 flex-col gap-1",
  METRIC_HEAD: "flex items-baseline justify-between gap-2",
  LANE: "flex h-2 items-center",
  VALUE: "shrink-0 text-right text-[13px]/5 font-semibold tabular-nums",
} as const;

// Carriers ---------------------------------------------------------------------

export const CARRIER = {
  STACK: "flex flex-col gap-2",
  ROW: "flex flex-col gap-2 rounded-tile bg-surface-container px-4 py-3",
  HEAD: "flex min-w-0 items-center gap-2",
  WIDTH: "ml-auto shrink-0 text-[13px]/5 font-semibold tabular-nums",
  ROLE: "min-w-0 truncate text-sm text-on-surface-variant",
  FIGURES: "grid grid-cols-4 gap-2",
  FIGURE: "flex min-w-0 flex-col",
  FIGURE_KEY: "truncate text-[11px] font-semibold uppercase tracking-[0.09em] text-on-surface-variant",
  FIGURE_VALUE: "truncate text-[13px]/5 font-semibold tabular-nums",
  TOTAL: "mt-auto flex items-baseline justify-between gap-4 px-1 pt-2",
  TOTAL_KEY: "text-sm font-semibold",
  TOTAL_VALUE: "text-xl font-semibold tabular-nums",
} as const;

// Findings ---------------------------------------------------------------------

export const FINDING = {
  STACK: "flex flex-col gap-3",
  ROW: "flex flex-col items-start gap-1.5",
  TEXT: "text-sm leading-relaxed text-pretty",
} as const;

// Settings ---------------------------------------------------------------------

export const SETTING = {
  GRID: "grid grid-cols-1 gap-x-8 gap-y-1 @3xl/card:grid-cols-2",
  ROW: "flex h-10 items-center justify-between gap-4 rounded-pill bg-surface-container px-4",
  KEY: "min-w-0 truncate text-[13px]/5 font-semibold text-on-surface-variant",
  VALUE: "shrink-0 text-right text-[13px]/5 font-semibold tabular-nums",
} as const;

// Glyphs -----------------------------------------------------------------------

export const GLYPH = { CHIP: 12, INLINE: 16, ACTION: 18 } as const;

export type FindingKind = "signal" | "antenna" | "silent" | "spread" | "busy" | "setting" | "clear";

/** One glyph per finding kind; no two kinds share one. */
export const FINDING_GLYPH = {
  signal: "signal_cellular_1_bar",
  antenna: "settings_input_antenna",
  silent: "do_not_disturb_on",
  spread: "alt_route",
  busy: "cell_tower",
  setting: "tune",
  clear: "check_circle",
} as const satisfies Record<FindingKind, MaterialSymbolName>;

export const FINDING_VARIANT = {
  signal: "warning",
  antenna: "warning",
  silent: "warning",
  spread: "warning",
  busy: "warning",
  setting: "info",
  clear: "success",
} as const satisfies Record<FindingKind, "warning" | "info" | "success">;

// Skeleton -----------------------------------------------------------------------

export const SKELETON = {
  TITLE: "h-7 w-44 rounded-inline",
  LINE: "h-5 w-64 max-w-full rounded-inline",
  NUMERAL: "h-[52px] w-36 rounded-inline",
  TALLY: "h-[9.75rem] w-full rounded-tile",
  FOOT: "h-16 w-full rounded-inline",
  PORT_ROW: "h-[4.25rem] w-full rounded-tile",
  CARRIER_ROW: "h-[5.25rem] w-full rounded-tile",
  FINDING: "h-14 w-full rounded-inline",
  SETTING_ROW: "h-10 w-full rounded-pill",
} as const;
