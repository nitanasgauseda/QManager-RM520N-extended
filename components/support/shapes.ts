// The /support family's only shapes module — the page and the Donate dialog both
// read from here. Geometry is restated per family, never imported across one.

// -----------------------------------------------------------------------------
// Page shell
// -----------------------------------------------------------------------------

/** The route wrapper. Every container query on this page keys off `main`. */
export const PAGE_ROOT = "@container/main mx-auto flex flex-col gap-5 p-2";

/**
 * The page header. `/support` is static, so the header carries no action and no
 * refresh — a title and one sentence saying what the page is for.
 */
export const PAGE_HEAD = {
  ROOT: "flex flex-col gap-5",
  TITLES: "flex max-w-[41rem] flex-col gap-1.5",
  TITLE: "text-3xl font-bold tracking-[-0.02em]",
  DESC: "text-on-surface-variant text-sm leading-relaxed text-pretty",
} as const;

// -----------------------------------------------------------------------------
// The card
// -----------------------------------------------------------------------------

/**
 * A peer card, not the anchor. The important marker is load-bearing: tailwind-merge
 * reads an arbitrary shadow as a COLOUR, so card.tsx's own default otherwise wins.
 */
export const CARD_SHELL =
  "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-[var(--shadow-whisper)]!";

/** Card padding: 28px, matching every sibling surface. */
export const CARD_PAD = "px-7";

/**
 * CardTitle takes its size from the call site; unsized it inherits 16px and
 * flattens the type ramp. It wraps, so leading-none has to go with it.
 */
export const CARD_TITLE = "min-w-0 text-lg leading-tight";

/**
 * card.tsx hardcodes the retired muted ink inside CardDescription, so the real
 * ink is written here and passed explicitly at every call site.
 */
export const CARD_DESC = "text-on-surface-variant text-sm";

/** The keyboard focus ring for the bare anchors on this page. */
export const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

// -----------------------------------------------------------------------------
// Get help — the action rows
// -----------------------------------------------------------------------------

/** The list of action rows: side by side once the card is wide enough for two. */
export const ACTION_LIST = "grid grid-cols-1 gap-2 @2xl/card:grid-cols-2";

/**
 * One 64px action row — a floor, not a pin, so a longer translation cannot clip.
 * The duration takes var(): Tailwind v4 drops the bare-var arbitrary shorthand.
 */
export const ACTION_ROW = {
  ROOT: "flex min-h-16 items-center gap-3.5 rounded-field bg-surface-container px-4 py-2.5 transition-[background-color] duration-[var(--duration-quick)] ease-quick hover:bg-surface-container-high",
  /** The 40px neutral disc. Colour and shape are allowed here, not in a header. */
  DISC:
    "grid size-10 shrink-0 place-items-center rounded-pill bg-surface-container-high text-on-surface-variant",
  GLYPH: "size-5",
  TEXT: "flex min-w-0 flex-1 flex-col gap-px",
  LABEL: "text-sm font-semibold",
  /** The destination sub-line, as prose. */
  DEST: "text-on-surface-variant truncate text-xs",
  /** The destination sub-line when it is an address the machine emits verbatim. */
  DEST_MONO: "text-on-surface-variant truncate font-mono text-xs",
  EXT: "text-on-surface-variant size-4 shrink-0",
} as const;

/** The glyph inside a pill. */
export const PILL_GLYPH = "size-4";

// -----------------------------------------------------------------------------
// The donate band and the shared wallet list
// -----------------------------------------------------------------------------

/**
 * The full-width donate band. Anchor in width only, so it stays a peer radius.
 */
export const BAND = {
  ROOT: "flex flex-col gap-5 rounded-card border-0 bg-surface px-7 py-6 shadow-[var(--shadow-whisper)]!",
  INNER:
    "flex flex-col gap-5 @2xl/main:flex-row @2xl/main:items-start @2xl/main:gap-6",
  /** The 72px primary disc — the one saturated element on the page. */
  DISC:
    "grid size-[4.5rem] shrink-0 place-items-center rounded-pill bg-primary text-primary-foreground",
  DISC_GLYPH: "size-[1.875rem]",
  TEXT: "flex min-w-0 flex-1 flex-col gap-2.5",
  TITLE: "text-lg font-semibold",
  BODY: "text-on-surface-variant text-sm leading-relaxed text-pretty",
} as const;

/** The donation addresses: one quiet block per wallet, one QR open at a time. */
export const WALLET = {
  LIST: "flex min-w-0 flex-col gap-2",
  ROW: "flex min-w-0 flex-col gap-2 rounded-field bg-surface-container px-4 py-3",
  HEAD: "flex flex-wrap items-baseline gap-x-2",
  COIN: "text-sm font-semibold",
  NETWORK: "text-on-surface-variant text-xs",
  /** Shown whole and selectable: the reader must be able to check every character. */
  ADDRESS: "font-mono text-xs break-all select-all",
  ACTIONS: "flex flex-wrap items-center gap-2",
  /**
   * Functional white, not a theme miss: the QR's black modules need a true-white
   * quiet zone in both themes, or the code is unscannable in dark mode.
   */
  QR_PLATE: "mt-1 w-max rounded-tile bg-white p-3",
  QR_IMAGE: "block size-48",
  NOTE: "text-on-surface-variant text-xs leading-relaxed text-pretty",
} as const;

// -----------------------------------------------------------------------------
// The Donate dialog
// -----------------------------------------------------------------------------

/**
 * Sized by constraint, not a breakpoint. The marker beats the primitive's own
 * responsive max-width, and the min() keeps the mobile inset it provides.
 */
export const DIALOG = {
  ROOT: "flex w-full max-w-[min(34rem,calc(100%-2rem))]! max-h-[calc(100dvh-2rem)] overflow-y-auto flex-col gap-[1.125rem] rounded-card p-[1.625rem]",
  /**
   * DialogHeader ships a column and centred text, so both are restated; the right
   * padding reserves the primitive's absolutely-placed close button.
   */
  HEAD: "flex flex-row items-start gap-3.5 pr-7 text-left",
  /** The 44px heart disc — the coarse-pointer floor, as a disc. */
  DISC:
    "grid size-11 shrink-0 place-items-center rounded-pill bg-primary text-primary-foreground",
  DISC_GLYPH: "size-[1.375rem]",
  TITLES: "flex min-w-0 flex-1 flex-col gap-1 text-left",
  /** `DialogTitle` ships `leading-none`, which clips a wrapped title. */
  TITLE: "text-lg leading-tight font-semibold",
  BODY: "flex flex-col gap-2.5",
  PARAGRAPH: "text-on-surface-variant text-sm leading-relaxed text-pretty",
} as const;
