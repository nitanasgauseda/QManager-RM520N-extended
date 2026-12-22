// Shared geometry for the Integrity and Weekly audit cards; skeletons import these too.

export const CARD = "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm";
export const PAD = "px-7";
export const BODY = "flex flex-col gap-[0.3125rem]";

/** Receipt row: key on the left edge, value or control on the right. */
export const ROW = "flex items-center justify-between gap-4 rounded-pill bg-surface-container px-4 py-[0.6875rem]";
export const ROW_LABEL = "flex shrink-0 items-center gap-1.5 text-[0.8125rem] font-semibold leading-5 text-on-surface-variant";
export const ROW_VALUE = "min-w-0 truncate text-right text-[0.8125rem] font-semibold tabular-nums";
/** A control row is as tall as the segmented track or a field: 42px. */
export const CONTROL_H = "h-[2.625rem]";
export const SELECT = "w-[7.5rem]";
export const SELECT_DAY = "w-[10rem]";

/** The verdict line under the rows. */
export const VERDICT = "flex flex-wrap items-center gap-2 px-1 pt-2";
export const VERDICT_TEXT = "text-on-surface-variant text-sm text-pretty";

/** A labelled run of changed files. */
export const SECTION = "flex flex-col gap-[0.3125rem] pt-3";
export const SECTION_HEAD = "flex flex-wrap items-center justify-between gap-2 px-1 pb-1";
export const SECTION_LABEL = "text-on-surface-variant text-xs font-semibold";
export const FILE_ROW =
  "flex flex-col gap-0.5 rounded-field bg-surface-container px-4 py-2 @2xl/card:flex-row @2xl/card:items-center @2xl/card:justify-between @2xl/card:gap-4";
export const FILE_PATH = "min-w-0 font-mono text-xs [overflow-wrap:anywhere]";
export const FILE_WHAT = "text-on-surface-variant shrink-0 text-xs";
/** Cap on rows drawn per group; the rest is counted. */
export const FILES_PER_GROUP = 10;

/** History rows: date left, verdict chips right. */
export const HISTORY_ROW =
  "flex flex-col gap-2 rounded-field bg-surface-container px-4 py-2.5 @lg/card:flex-row @lg/card:items-center @lg/card:justify-between";
export const HISTORY_DATE = "shrink-0 whitespace-nowrap text-[0.8125rem] font-semibold tabular-nums";
export const HISTORY_CHIPS = "flex flex-wrap items-center gap-1.5 @lg/card:justify-end";
export const HISTORY_SKELETON_ROWS = 3;

/** Honeypot: port toggle chips, two-up stats, top lists and hit rows. */
export const HP = {
  CHIPS: "flex flex-wrap items-center justify-end gap-1.5",
  CHIP: "h-9 gap-1.5 px-3.5 text-[0.8125rem] font-semibold tabular-nums",
  CHIP_ON: "bg-primary text-primary-foreground hover:bg-primary/90",
  CHIP_OFF: "bg-surface-container-high text-on-surface-variant hover:bg-surface-container-high",
  PAIR: "grid gap-[0.3125rem] @lg/card:grid-cols-2 @lg/card:gap-x-3",
  PORTS: "flex flex-wrap items-center gap-1.5 px-1 pt-1",
  TOP_ROW: "flex h-8 items-center justify-between gap-3 rounded-field bg-surface-container px-3",
  TOP_VALUE: "min-w-0 truncate font-mono text-xs",
  TOP_COUNT: "text-on-surface-variant shrink-0 text-xs font-semibold tabular-nums",
  LIST: "flex max-h-80 flex-col gap-[0.3125rem] overflow-y-auto pr-1",
  HIT_ROW:
    "flex flex-col gap-1 rounded-field bg-surface-container px-4 py-2 @xl/card:flex-row @xl/card:items-center @xl/card:justify-between @xl/card:gap-4",
  HIT_LEFT: "flex min-w-0 items-center gap-3",
  HIT_TIME: "shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums",
  HIT_SRC: "min-w-0 truncate font-mono text-xs",
  HIT_RIGHT: "flex min-w-0 items-center gap-2 @xl/card:justify-end",
  HIT_DETAIL: "min-w-0 truncate font-mono text-xs text-on-surface-variant",
  BAN_ROW: "flex min-h-10 items-center justify-between gap-3 rounded-field bg-surface-container py-1 pl-4 pr-1.5",
  EMPTY: "rounded-field bg-surface-container px-4 py-3 text-on-surface-variant text-[0.8125rem]",
  WARN: "flex items-start gap-1.5 px-1 text-warning-on-surface text-[0.8125rem] leading-relaxed text-pretty",
} as const;
/** Recent hits drawn before the list scrolls; the CGI sends 50. */
export const HP_RECENT = 50;
export const HP_TOP = 5;

/** SIM data: label over value on a narrow card, side by side when there is room; long values wrap. */
export const SIM_SCAN = {
  ROW: "flex flex-col gap-0.5 rounded-field bg-surface-container px-4 py-2.5 @md/card:flex-row @md/card:items-baseline @md/card:justify-between @md/card:gap-4",
  VALUE: "min-w-0 text-[0.8125rem] font-semibold tabular-nums [overflow-wrap:anywhere] @md/card:text-right",
  NET: "flex min-h-8 items-center justify-between gap-3 rounded-field bg-surface-container px-4 py-1.5",
  NET_NAME: "min-w-0 truncate text-[0.8125rem] font-semibold",
  NET_META: "text-on-surface-variant shrink-0 text-xs tabular-nums",
  CHANGE: "flex flex-col gap-1.5 rounded-field bg-surface-container px-4 py-2.5",
  CHANGE_TIME: "text-on-surface-variant text-xs font-semibold tabular-nums",
  CHANGE_FILE: "text-[0.8125rem] font-semibold",
  DETAIL: "text-on-surface-variant text-xs [overflow-wrap:anywhere]",
} as const;
