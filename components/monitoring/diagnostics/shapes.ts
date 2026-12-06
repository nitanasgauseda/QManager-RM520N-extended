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
