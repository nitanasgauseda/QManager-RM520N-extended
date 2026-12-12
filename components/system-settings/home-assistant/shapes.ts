// Home Assistant page: receipt rows, the one-time token box and skeleton slivers.

/** Key on the left edge, value on the right. */
export const RECEIPT = {
  STACK: "flex flex-col gap-[0.3125rem]",
  ROW: "flex min-h-10 items-center justify-between gap-4 rounded-pill bg-surface-container px-4 py-1",
  LABEL: "shrink-0 text-[0.8125rem] font-semibold text-on-surface-variant",
  VALUE: "min-w-0 truncate text-right text-[0.8125rem] font-semibold tabular-nums",
  VALUE_MONO: "min-w-0 truncate text-right font-mono text-xs",
  NONE: "text-on-surface-variant text-[0.8125rem] font-medium",
  ACTIONS: "flex min-w-0 items-center gap-1.5",
} as const;

/** Full-width cards stacked; each recomposes on its own card width. */
export const PAGE_STACK = "flex flex-col gap-5";

/** Rows and fields two-up on a wide card, so no row spans the whole page. */
export const GROUP_GRID = "grid @3xl/card:grid-cols-2";
export const PAIR = "grid gap-[0.3125rem] @3xl/card:grid-cols-2 @3xl/card:gap-x-3";
export const SPLIT = "grid gap-5 @3xl/card:grid-cols-2 @3xl/card:items-start";

/** Fields under their label (rail rows); short numbers keep a fixed width. */
export const RAIL_FIELD_MONO = "w-full font-mono text-[0.84375rem] font-medium";
export const RAIL_FIELD_NUMBER = "w-36 text-[0.84375rem] font-medium tabular-nums";

/** A field's own error line, under the field it concerns. */
export const FIELD_ERROR = "text-destructive-on-surface text-[0.78125rem] font-medium";

/** The freshly generated token, shown once. */
export const TOKEN_BOX = {
  ROOT: "flex flex-col gap-2 rounded-field bg-primary-container px-4 py-3 text-on-primary-container",
  LINE: "flex items-center gap-2",
  VALUE: "min-w-0 flex-1 break-all font-mono text-xs",
  NOTE: "text-[0.78125rem] font-medium",
} as const;

export const SKELETON = {
  ROW: "h-10 rounded-pill",
  FIELD: "h-[2.625rem] w-full rounded-field",
  ACTION: "h-[2.625rem] w-32 rounded-pill",
} as const;
