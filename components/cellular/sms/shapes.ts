// Hidden SMS detector card geometry. The loaded card and its skeleton import from here.

export const HIDDEN = {
  CARD: "@container/card flex flex-col gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]",
  PAD: "px-6",
  BODY: "flex min-h-0 flex-1 flex-col gap-[0.3125rem]",
  /** Control and receipt rows: key on the left edge, value on the right. */
  ROW: "flex min-h-[3.25rem] items-center justify-between gap-4 rounded-pill bg-surface-container px-4 py-[0.3125rem]",
  ROW_LABEL: "flex min-w-0 items-center gap-1.5 text-[0.8125rem] font-semibold leading-5 text-on-surface-variant",
  ROW_VALUE: "flex min-w-0 items-center justify-end gap-2 text-right text-[0.8125rem] font-semibold tabular-nums",
  /** Two rows side by side on a wide card. */
  PAIR: "grid gap-[0.3125rem] @3xl/card:grid-cols-2 @3xl/card:gap-x-3",
  NOTE: "text-on-surface-variant flex items-start gap-1.5 px-1 pt-1 text-[0.8125rem] leading-relaxed text-pretty",
  SECTION: "flex flex-col gap-[0.3125rem] pt-3",
  SECTION_LABEL: "text-on-surface-variant px-1 pb-1 text-xs font-semibold",
  LIST: "flex max-h-80 flex-col gap-[0.3125rem] overflow-y-auto pr-1",
  /** Log row: time and sender left, kind and port right. */
  LOG_ROW:
    "flex flex-col gap-1 rounded-field bg-surface-container px-4 py-2 @lg/card:flex-row @lg/card:items-center @lg/card:justify-between @lg/card:gap-4",
  LOG_LEFT: "flex min-w-0 items-center gap-3",
  LOG_TIME: "shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums",
  LOG_SENDER: "min-w-0 truncate font-mono text-xs",
  LOG_RIGHT: "flex flex-wrap items-center gap-2 @lg/card:justify-end",
  LOG_PORT: "text-on-surface-variant text-xs tabular-nums",
  EMPTY: "rounded-field bg-surface-container px-4 py-3 text-on-surface-variant text-[0.8125rem]",
  GLYPH: 12,
  ACTION_GLYPH: 18,
} as const;

export const HIDDEN_SKELETON = {
  LABEL: "h-5 w-28 rounded-inline",
  CONTROL: "h-[2.625rem] w-36 rounded-pill",
  CHIP: "h-[1.375rem] w-28 rounded-pill",
  LINE: "h-5 w-full max-w-[32rem] rounded-inline",
  EMPTY: "h-11 w-full rounded-field",
  ACTION: "h-[2.625rem] w-32 rounded-pill",
} as const;
