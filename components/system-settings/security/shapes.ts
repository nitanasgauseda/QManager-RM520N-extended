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
