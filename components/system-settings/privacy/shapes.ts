// Privacy page geometry. Loaded cards and their skeletons import from here.

/** One full-width card per feature; each recomposes into two columns on its own width. */
export const STACK = "flex flex-col gap-5";
export const CELL = "flex min-w-0 flex-col";

/** The card body; `flex-1` lets the history list absorb a row-mate's slack. */
export const BODY = "flex min-h-0 flex-1 flex-col gap-[0.3125rem]";

/** Control row: label on the left edge, a 42px control on the right. */
export const ROW = "flex min-h-[3.25rem] items-center justify-between gap-4 rounded-pill bg-surface-container px-4 py-[0.3125rem]";
export const ROW_LABEL = "flex min-w-0 items-center gap-1.5 text-[0.8125rem] font-semibold leading-5 text-on-surface-variant";
export const ROW_VALUE = "min-w-0 truncate text-right text-[0.8125rem] font-semibold tabular-nums";
export const ROW_VALUE_MONO = "min-w-0 truncate text-right font-mono text-xs";
export const ROW_NONE = "text-on-surface-variant text-[0.8125rem] font-medium";
export const CONTROL_H = "h-[2.625rem]";
export const SELECT = "w-[8.5rem] tabular-nums";
export const NUMBER_FIELD = "w-36";

/** A labelled run inside the card. */
export const SECTION = "flex flex-col gap-[0.3125rem] pt-3 first:pt-0";
export const SECTION_LABEL = "text-on-surface-variant px-1 pb-1 text-xs font-semibold";

/** One quiet line of state copy, and a consequence that must stay visible. */
export const NOTE = "text-on-surface-variant px-1 text-[0.8125rem] leading-relaxed text-pretty";
export const VERDICT = "flex flex-wrap items-center gap-2 px-1 pt-2";

/** Old address → new address, both mono. */
export const ADDR_PAIR = "flex min-w-0 items-center justify-end gap-1.5 font-mono text-xs";
export const ADDR_OLD = "text-on-surface-variant min-w-0 truncate";
export const ADDR_NEW = "min-w-0 truncate";

/** History: date left, new address and verdict right; scrolls inside the card. */
export const HISTORY = {
  LIST: "flex max-h-72 flex-col gap-[0.3125rem] overflow-y-auto pr-1",
  ROW: "flex min-h-10 items-center justify-between gap-3 rounded-field bg-surface-container px-4 py-1.5",
  DATE: "shrink-0 whitespace-nowrap text-[0.8125rem] font-semibold tabular-nums",
  RIGHT: "flex min-w-0 items-center gap-2",
} as const;
export const HISTORY_SKELETON_ROWS = 3;

/** Usage this month: the bar under one line of figures. */
export const USAGE = {
  ROOT: "flex flex-col gap-2 rounded-tile bg-surface-container px-4 py-3",
  LINE: "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1",
  FIGURE: "text-[0.9375rem] font-semibold tabular-nums",
  CAPTION: "text-on-surface-variant text-xs tabular-nums",
} as const;

/** Settings left, readings right on a wide card. */
export const SPLIT = "grid gap-5 @3xl/card:grid-cols-2 @3xl/card:items-start";
export const COL = "flex min-w-0 flex-col gap-[0.3125rem]";
export const CHECKS = {
  LIST: "flex flex-col gap-[0.3125rem]",
  ROW: "flex items-start gap-3 rounded-field bg-surface-container px-4 py-3",
  BOX: "mt-0.5",
  TEXT: "flex min-w-0 flex-col gap-0.5",
  LABEL: "text-[0.8125rem] font-semibold leading-5",
  WARN: "text-warning-on-surface text-xs leading-relaxed text-pretty",
} as const;
export const FIELD_STACK = "flex flex-col gap-1.5";
export const FIELD_LABEL = "px-1 text-[0.8125rem] font-semibold text-on-surface-variant";
export const FIELD_ERROR = "text-destructive-on-surface px-1 text-xs font-medium";

export const SKELETON = {
  LABEL: "h-5 w-28 rounded-inline",
  CONTROL: "h-[2.625rem] w-36 rounded-pill",
  VALUE: "h-5 w-24 rounded-inline",
  LINE: "h-5 w-full max-w-96 rounded-inline",
  ACTION: "h-[2.625rem] w-32 rounded-pill",
  HISTORY: "h-10 w-full rounded-field",
  USAGE: "h-[4.75rem] w-full rounded-tile",
  CHECK: "h-12 w-full rounded-field",
  FIELD: "h-[2.625rem] w-full rounded-field",
} as const;
