"use client";

import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { bandText, cellText, networkText } from "@/components/monitoring/radio-cell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRadioEvents } from "@/hooks/use-radio-events";
import { transitionStandard } from "@/lib/motion";
import type { RadioChange } from "@/types/radio-events";

import { CHANGE } from "./shapes";

const K = "networkEvents.change";
const WEEK = 7 * 86400;

const channelText = (band: string, channel: string) =>
  `${bandText(band)}, ${band.startsWith("N") ? "NR-ARFCN" : "EARFCN"} ${channel}`;

/** One value of a change in words; the formats are listed in types/radio-events.ts. */
function valueText(kind: RadioChange["kind"], value: string, t: TFunction<"common">): string {
  const p = value.split("/");
  switch (kind) {
    case "cell":
      return [p[1] && bandText(p[1]), cellText(p[0], t)].filter(Boolean).join(", ");
    case "nr":
    case "chan":
      return channelText(p[0], p[1] ?? "");
    case "near":
      return `${channelText(p[0], p[1] ?? "")}, PCI ${p[2] ?? ""}`;
    case "bw":
      return `${value} MHz`;
    case "ca_gone":
      return value.split("+").map(bandText).join(" + ");
  }
}

function facts(c: RadioChange, t: TFunction<"common">, locale: string): [string, string][] {
  const day = (v: number) => new Date(v * 1000).toLocaleDateString(locale, { dateStyle: "medium" });
  const when = (v: number) => new Date(v * 1000).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const [key, role, band, channel] = c.subject.split("/");
  const out: [string, string][] = [
    c.kind === "cell" || c.kind === "near"
      ? [t(`${K}.network`), networkText(key)]
      : [t(`${K}.cell`), cellText(key, t)],
  ];
  if (c.kind === "bw" && band) {
    out.push([t(`${K}.carrier`), `${channelText(band, channel ?? "")} (${t(`${K}.${role === "PCC" ? "main" : "secondary"}`)})`]);
  }
  // A cell or 5G channel can come beside the earlier ones; a channel or width replaces its own.
  const added = c.kind === "cell" || c.kind === "nr";
  out.push([t(`${K}.${added ? "old_usual" : "old"}`), c.old === null ? t(`${K}.none`) : valueText(c.kind, c.old, t)]);
  out.push(c.new === null ? [t(`${K}.now`), t(`${K}.gone`)] : [t(`${K}.new`), valueText(c.kind, c.new, t)]);
  out.push([t(`${K}.first`), when(c.first)], [t(`${K}.last`), when(c.last)]);
  if (c.kind !== "ca_gone") out.push([t(`${K}.${c.kind === "near" ? "scans" : "sessions"}`), String(c.count)]);
  out.push([t(`${K}.days`), String(c.days)]);
  const until = c.kind === "ca_gone" ? c.detected : c.first;
  out.push([t(`${K}.compared`), t(`${K}.period`, { from: day(c.compared_from), to: day(until) })]);
  return out;
}

/** What is known about one lasting change; asked when its row is opened. */
export function ChangeDetails({ id, changeId }: { id: string; changeId: string }) {
  const { t, i18n } = useTranslation("common");
  const { data, error, isLoading, refresh } = useRadioEvents("changes", { id: changeId, range: "30d" });
  const change = data?.rows.find((r) => r.id === changeId);

  let body;
  if (isLoading) {
    body = <Skeleton className="h-24 rounded-tile" aria-busy="true" />;
  } else if (!change) {
    body = (
      <p className="text-on-surface-variant flex flex-wrap items-center gap-x-3 gap-y-1">
        {t(`${K}.${error ? "failed" : "missing"}`)}
        {error ? (
          <Button type="button" variant="tonal-neutral" size="sm" className="pointer-coarse:h-11" onClick={refresh}>
            {t(`${K}.retry`)}
          </Button>
        ) : null}
      </p>
    );
  } else {
    const notes = [
      change.kind === "ca_gone"
        ? t(`${K}.ca_gone`, {
            n: change.count,
            day: new Date((change.compared_from + WEEK) * 1000).toLocaleDateString(i18n.language, { dateStyle: "medium" }),
          })
        : null,
      change.kind === "near" ? t(`${K}.near`) : null,
      t(`${K}.${["cell", "nr", "near"].includes(change.kind) ? "context_first" : "context"}`),
      t(`${K}.cause`),
      data && !data.enabled ? t(`${K}.off`) : null,
    ];
    body = (
      <>
        <dl className={CHANGE.LIST}>
          {facts(change, t, i18n.language).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className={CHANGE.LABEL}>{label}</dt>
              <dd className={CHANGE.VALUE}>{value}</dd>
            </div>
          ))}
        </dl>
        {notes.map((n) => (n ? <p key={n} className={CHANGE.NOTE}>{n}</p> : null))}
      </>
    );
  }
  return (
    <motion.div
      id={id}
      className={CHANGE.ROOT}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={transitionStandard}
    >
      {body}
    </motion.div>
  );
}
