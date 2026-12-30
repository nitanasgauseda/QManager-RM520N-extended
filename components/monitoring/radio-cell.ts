import type { TFunction } from "i18next";

/** "n78" for the modem's "N78"; LTE bands stay "B3". */
export const bandText = (band: string) => band.replace(/^N/, "n");

/** A cell key ("246-01-1000001", "246-01-n123") as people read it: eNB and sector for LTE, the whole number for 5G. */
export function cellText(key: string, t: TFunction<"common">): string {
  const id = key.slice(key.lastIndexOf("-") + 1);
  if (id.startsWith("n")) return t("radioCell.nr", { cell: id.slice(1) });
  const n = Number(id);
  return Number.isInteger(n) ? t("radioCell.lte", { enb: Math.floor(n / 256), sector: n % 256 }) : key;
}

/** The network part of a key: "246-01". */
export const networkText = (key: string) => key.split("-").slice(0, 2).join("-");
