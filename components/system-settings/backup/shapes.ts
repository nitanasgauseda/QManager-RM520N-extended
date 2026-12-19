// Geometry for the modem calibration backup card; its skeleton imports these too.

export const EFS = {
  CARD: "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm @3xl/main:col-span-2",
  PAD: "px-7",
  /** One column on a narrow card; receipt left and partitions right on a wide one. */
  BODY: "grid grid-cols-1 gap-5 @4xl/card:grid-cols-2 @4xl/card:gap-6",
  COL: "flex min-w-0 flex-col gap-[0.3125rem]",
  /** Receipt row: key on the left edge, value on the right. */
  ROW: "flex items-center justify-between gap-4 rounded-pill bg-surface-container px-4 py-[0.6875rem]",
  ROW_LABEL: "shrink-0 text-[0.8125rem] font-semibold leading-5 text-on-surface-variant",
  ROW_VALUE: "min-w-0 truncate text-right text-[0.8125rem] font-semibold leading-5 tabular-nums",
  ROW_MONO: "min-w-0 truncate text-right font-mono text-xs leading-5",
  WARN: "flex items-start gap-2 px-1 text-warning-on-surface text-[0.8125rem] leading-relaxed text-pretty",
  NOTE: "flex items-start gap-2 px-1 text-on-surface-variant text-[0.8125rem] leading-relaxed text-pretty",
  NOTE_ICON: "mt-[0.1875rem] size-3.5 flex-none",
  /** The verdict or progress line above the receipt. */
  STATE: "flex flex-wrap items-center gap-2 px-1 pb-1",
  PROGRESS: "flex flex-col gap-2 px-1 pb-1",
  PART_ROW: "flex min-h-10 items-center justify-between gap-3 rounded-field bg-surface-container py-1 pl-4 pr-1.5",
  PART_NAME: "min-w-0 truncate font-mono text-xs",
  PART_RIGHT: "flex shrink-0 items-center gap-3",
  PART_SIZE: "text-on-surface-variant text-xs font-semibold tabular-nums",
  EMPTY: "rounded-field bg-surface-container px-4 py-3 text-on-surface-variant text-[0.8125rem]",
} as const;

/** Receipt rows drawn above the partition list; the skeleton draws the same count. */
export const EFS_RECEIPT_ROWS = 4;
/** Partitions the backend reads; the skeleton draws this many rows. */
export const EFS_PARTITION_ROWS = 8;
