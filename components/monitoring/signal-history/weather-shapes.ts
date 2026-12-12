// Weather vs signal card: geometry shared by the loaded view and its skeleton.

export const WEATHER = {
  CARD: "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm",
  PAD: "px-7",
  /** Toggle beside the comparison on a wide card, so a row never spans the full page. */
  BODY: "grid gap-5 @3xl/card:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] @3xl/card:items-start @3xl/card:gap-10",
  /** Label on the left edge, the On/Off pill on the right. */
  TOGGLE_ROW: "flex min-h-[2.875rem] flex-wrap items-center justify-between gap-3",
  TOGGLE_LABEL: "text-[0.9375rem] font-semibold",
  SUMMARY: "text-base font-semibold leading-snug text-pretty tabular-nums",
  NOTE: "text-on-surface-variant text-sm leading-relaxed text-pretty",
  STACK: "flex flex-col gap-[0.3125rem]",
  /** Key, rain value, dry value: three columns so each figure holds its own edge. */
  HEAD_ROW: "grid grid-cols-[1fr_6.5rem_6.5rem] items-center gap-3 px-4",
  HEAD_CELL: "inline-flex items-center justify-end gap-1.5 text-on-surface-variant text-xs font-semibold",
  ROW: "grid h-10 grid-cols-[1fr_6.5rem_6.5rem] items-center gap-3 rounded-pill bg-surface-container px-4",
  KEY: "truncate text-[0.8125rem] font-semibold text-on-surface-variant",
  VALUE: "text-right text-[0.8125rem] font-semibold tabular-nums",
  VALUE_DRY: "text-right text-[0.8125rem] font-semibold tabular-nums text-on-surface-variant",
  SKELETON_LINE: "h-6 w-3/4 rounded-inline",
  SKELETON_ROW: "h-10 rounded-pill",
  SKELETON_LABEL: "h-[1.375rem] w-36 rounded-inline",
  SKELETON_PILL: "h-[2.625rem] w-32 rounded-pill",
} as const;

/** Precipitation overlay: neutral ink, since rain has no role hue. */
export const PRECIP_FILL = "var(--on-surface-variant)";
export const PRECIP_OPACITY = 0.28;
/** Floor for the rain axis, so a drizzle never draws a full-height bar. */
export const PRECIP_AXIS_FLOOR_MM = 2;
