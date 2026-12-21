// Network diagnostics geometry; the skeletons import these rows so they cannot drift.

export const PAGE_ROOT = "@container/main mx-auto flex flex-col gap-5 p-2";

/** Two cards a row on a wide page; each card absorbs its row-mate's slack in its result region. */
export const CARD_GRID =
  "grid grid-cols-1 items-stretch gap-5 *:h-full *:min-w-0 *:*:data-[slot=card]:h-full @4xl/main:grid-cols-2";

export const CARD = "@container/card h-full gap-5 rounded-card border-0 bg-surface py-6 shadow-sm";
export const PAD = "px-7";
export const CARD_TITLE = "text-lg leading-tight";
export const CARD_DESC = "text-on-surface-variant text-sm";
export const BODY = "flex min-h-0 flex-1 flex-col gap-5";

/** The input row: host takes the room, the count field stays narrow. */
export const FIELDS = "flex flex-col gap-3 @md/card:flex-row @md/card:items-end";
export const FIELD = "flex min-w-0 flex-1 flex-col gap-1.5";
export const FIELD_NARROW = "flex w-full flex-col gap-1.5 @md/card:w-28";
export const FIELD_LABEL = "text-on-surface-variant text-[0.8125rem] font-semibold";

/** Receipt rows: key on the left edge, value on the right. */
export const ROWS = "flex flex-col gap-[0.3125rem]";
export const ROW =
  "flex h-10 items-center justify-between gap-4 rounded-pill bg-surface-container px-4";
export const ROW_LABEL = "shrink-0 text-[0.8125rem] font-semibold text-on-surface-variant";
export const ROW_VALUE = "min-w-0 truncate text-right text-[0.8125rem] font-semibold tabular-nums";
export const ROW_VALUE_MONO = "min-w-0 truncate text-right font-mono text-xs";
export const ROW_MUTED = "text-on-surface-variant text-[0.8125rem] font-medium";

/** A trace hop: ttl, address, round trip. */
export const HOP =
  "grid h-9 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 rounded-pill bg-surface-container px-4";
export const HOP_TTL = "text-on-surface-variant text-[0.8125rem] font-semibold tabular-nums";

/** The result region nominated to absorb the row's slack. */
export const RESULT = "flex min-h-0 flex-1 flex-col gap-3";
export const EMPTY = "text-on-surface-variant text-sm text-pretty";

/** Skeleton mirrors. */
export const SKELETON_ROW = "h-10 rounded-pill";
export const SKELETON_HOP = "h-9 rounded-pill";
export const SKELETON_CHIP = "h-[1.375rem] w-24 rounded-pill";

/** Throttling check: the full-width card above the tools. */
export const THROTTLE = {
  SPAN: "@4xl/main:col-span-2",
  GRID: "grid grid-cols-1 items-stretch gap-3 @3xl/card:grid-cols-3",
  BLOCK: "flex min-w-0 flex-col gap-3 rounded-card bg-surface-container px-4 py-4",
  HEAD: "flex flex-wrap items-center justify-between gap-x-3 gap-y-2",
  QUESTION: "text-sm font-semibold text-pretty",
  WHY: "text-on-surface-variant text-[0.8125rem] text-pretty",
  FIGURES: "mt-auto flex flex-col gap-1.5",
  FIGURE: "flex flex-wrap items-baseline justify-between gap-x-3",
  FIGURE_LABEL: "text-on-surface-variant text-[0.8125rem]",
  FIGURE_VALUE: "ml-auto text-right text-[0.8125rem] font-semibold tabular-nums",
  PROGRESS: "flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card bg-surface-container px-4 py-4",
  PROGRESS_TEXT: "flex min-w-48 flex-1 flex-col gap-1 text-sm",
  DOTS: "flex gap-1.5",
  DOT: "size-2 rounded-pill",
  HISTORY: "flex flex-col gap-1",
  HISTORY_ROW: "grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 px-4",
  HISTORY_HEAD: "text-on-surface-variant pb-1 text-xs font-semibold",
  HISTORY_ITEM:
    "min-h-10 w-full rounded-pill text-left text-[0.8125rem] tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
  HISTORY_ON: "bg-primary-container text-on-primary-container font-semibold",
  HISTORY_OFF: "hover:bg-surface-container",
  SKELETON: "h-40 rounded-card",
} as const;
