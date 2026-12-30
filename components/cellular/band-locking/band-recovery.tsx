"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import type { BandRecovery } from "@/lib/radio-events";
import type { RadioRecoveries } from "@/types/radio-events";

import { BAND_RECOVERY } from "./shapes";

// What the outage history says about the bands of one card, and the step before a band with such a history is
// switched off. Evidence only: nothing here selects or writes a band.

const K = "band_locking.recovery";
/** Below this share the figure would round to zero. */
const LOW_SHARE = 0.1;

type Mode = "lte" | "sa";

/** The latest outage that ended on the band by itself; the Outages page scrolls to it. */
function evidenceHref(data: RadioRecoveries, mode: Mode, band: string): string {
  const row = data.rows.find(
    (r) =>
      r.reason === "ok" &&
      r.acted === "none" &&
      r.after?.cell?.band === band &&
      (r.after.mode === "5G-SA") === (mode === "sa") &&
      (data.network === null || `${r.after.cell.mcc}-${r.after.cell.mnc}` === data.network),
  );
  return `/monitoring/outages/${row ? `#outage-${row.start}` : ""}`;
}

function useSentences() {
  const { t, i18n } = useTranslation("cellular");
  const pct = (v: number) => v.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
  return {
    t,
    band: ({ band, timeShare, recoveries, rated }: BandRecovery) =>
      [
        timeShare === null
          ? t(`${K}.share_unknown`, { band })
          : timeShare < LOW_SHARE
            ? t(`${K}.share_low`, { band, share: pct(LOW_SHARE) })
            : t(`${K}.share`, { band, share: pct(timeShare) }),
        t(`${K}.recovered`, { n: recoveries, total: rated }),
      ].join(" "),
    rest: ({ unknown, acted }: RadioRecoveries["summary"]) =>
      [
        unknown > 0 ? t(`${K}.unknown`, { n: unknown }) : "",
        acted > 0 ? t(`${K}.acted`, { n: acted }) : "",
      ]
        .filter(Boolean)
        .join(" "),
  };
}

/** One line per band under the chip grid; the marks on the chips point here. */
export function BandRecoveryNotes({
  data,
  mode,
  recoveries,
}: {
  data: RadioRecoveries;
  mode: Mode;
  recoveries: BandRecovery[];
}) {
  const { t, band, rest } = useSentences();
  const tail = rest(data.summary);
  return (
    <div className={BAND_RECOVERY.ROOT}>
      <p className={BAND_RECOVERY.TITLE}>
        <MaterialSymbol name="history" size={16} className="flex-none" />
        {t(`${K}.title`)}
      </p>
      <ul className={BAND_RECOVERY.LIST}>
        {recoveries.map((r) => (
          <li key={r.band}>
            {band(r)}{" "}
            <Link
              href={evidenceHref(data, mode, r.band)}
              aria-label={`${t(`${K}.link`)}: ${r.band}`}
              className={BAND_RECOVERY.LINK}
            >
              {t(`${K}.link`)}
            </Link>
          </li>
        ))}
      </ul>
      {tail ? <p>{tail}</p> : null}
    </div>
  );
}

/** Asked once, before a selection that switches such a band off is sent. */
export function BandRemovalDialog({
  open,
  data,
  removed,
  onBack,
  onApply,
  onClosed,
}: {
  open: boolean;
  data: RadioRecoveries;
  removed: BandRecovery[];
  onBack: () => void;
  onApply: () => void;
  /** Puts the focus back on Apply. */
  onClosed: () => void;
}) {
  const { t, band, rest } = useSentences();
  const bands = removed.map((r) => r.band).join(", ");
  const tail = rest(data.summary);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onBack()}>
      <AlertDialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onClosed();
        }}
      >
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>{t(`${K}.dialog.title`, { bands })}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-3 text-left text-pretty">
              {removed.map((r) => (
                <p key={r.band}>{band(r)}</p>
              ))}
              {tail ? <p>{tail}</p> : null}
              <p className="text-on-surface font-medium">{t(`${K}.dialog.advice`, { bands })}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel variant="tonal-neutral" size="action">
            {t(`${K}.dialog.back`)}
          </AlertDialogCancel>
          <AlertDialogAction size="action" onClick={onApply}>
            {t(`${K}.dialog.apply`)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
