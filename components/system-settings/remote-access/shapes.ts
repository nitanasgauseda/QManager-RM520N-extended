// Remote access: the receipt rows under the settings group; skeletons import these.

/** Key on the left edge, value on the right. */
export const RECEIPT = {
  STACK: "flex flex-col gap-[0.3125rem]",
  ROW: "flex h-10 items-center justify-between gap-4 rounded-pill bg-surface-container px-4",
  LABEL: "shrink-0 text-[0.8125rem] font-semibold text-on-surface-variant",
  VALUE: "min-w-0 truncate text-right text-[0.8125rem] font-semibold tabular-nums",
  VALUE_MONO: "min-w-0 truncate text-right font-mono text-xs",
  NONE: "text-on-surface-variant text-[0.8125rem] font-medium",
} as const;

/** A field's own error line, under the field it concerns. */
export const FIELD_ERROR = "text-destructive-on-surface text-[0.78125rem] font-medium";

/** The fact line under the group (shared address, how to open the new name). */
export const FACT = "flex flex-col items-start gap-1.5";
export const FACT_TEXT = "text-on-surface-variant text-[0.8125rem] leading-relaxed text-pretty";

export const SKELETON = {
  ROW: "h-10 rounded-pill",
  GROUP: "h-72 rounded-tile",
  ACTION: "h-[2.625rem] w-32 rounded-pill",
} as const;

/** Carrier NAT facts: long values wrap, so the row grows instead of cutting them. */
export const HOLE = {
  ROW: "flex min-h-10 flex-col justify-center gap-0.5 rounded-field bg-surface-container px-4 py-2 @lg/card:flex-row @lg/card:items-center @lg/card:justify-between @lg/card:gap-4",
  VALUE: "min-w-0 text-[0.8125rem] font-semibold tabular-nums [overflow-wrap:anywhere] @lg/card:text-right",
} as const;
