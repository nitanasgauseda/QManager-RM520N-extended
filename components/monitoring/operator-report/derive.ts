import type { OperatorReport } from "@/hooks/use-operator-report";

/** LTE downlink bandwidth by the index the modem reports. */
export const LTE_BW_MHZ = [1.4, 3, 5, 10, 15, 20];

/** Below this many judged minutes a percentage says little. */
const MIN_JUDGED = 10;

export type CheckVerdict = "good" | "partly" | "lte" | "few";

export function checkVerdict(s: OperatorReport["stats"]): CheckVerdict {
  const judged = s ? s.real + s.lte_only : 0;
  if (!s || judged < MIN_JUDGED) return "few";
  const used = s.real / judged;
  return used >= 0.7 ? "good" : used >= 0.3 ? "partly" : "lte";
}

/** Slow hours as local-time ranges ("18:00–22:00"), joined over midnight; empty when there are none. */
export function slowRanges(hours: { h: number; slow: boolean }[]): string {
  const slow = new Set(hours.filter((h) => h.slow).map((h) => h.h));
  if (slow.size === 0) return "";
  if (slow.size === 24) return "0:00–24:00";
  const out: string[] = [];
  for (let h = 0; h < 24; h++) {
    if (!slow.has(h) || slow.has((h + 23) % 24)) continue;
    let end = h;
    while (slow.has(end % 24)) end++;
    out.push(`${h}:00–${end % 24}:00`);
  }
  return out.join(", ");
}
