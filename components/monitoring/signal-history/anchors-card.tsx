"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleDotIcon,
  CircleHelpIcon,
  PowerOffIcon,
} from "lucide-react";

import { bandText, cellText } from "@/components/monitoring/radio-cell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { useModemStatus } from "@/hooks/use-modem-status";
import { useRadioEvents } from "@/hooks/use-radio-events";
import { anchorBands, anchorNrMinutes, anchorShare, compareAnchors, type AnchorVerdict } from "@/lib/radio-events";
import { cn } from "@/lib/utils";
import type { RadioAnchor, RadioRange } from "@/types/radio-events";

const K = "longHistory.anchors";
const ALL = "all";
/** Rows drawn before "Show all". */
const FIRST_ROWS = 6;
const CELL_ROW = "bg-surface-container flex flex-col gap-3 rounded-card px-4 py-3";
const LINK = "inline-flex items-center gap-1 underline-offset-4 hover:underline";
const CHEVRON = "transition-transform duration-(--duration-quick) ease-standard";

const glyph = (className: string) => <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />;

const rowKey = (r: RadioAnchor) => `${r.cell.key}|${r.cell.band}|${r.earfcn}`;

function useFormat() {
  const { t, i18n } = useTranslation("common");
  const whole = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 });
  const tenth = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  return {
    t,
    n: (v: number) => whole.format(v),
    pct: (v: number) => `${whole.format(v)}\u00a0%`,
    lossPct: (r: RadioAnchor) => `${tenth.format(r.pings > 0 ? (r.lost / r.pings) * 100 : 0)}\u00a0%`,
    // The value is the upper edge of a histogram step, so it is never written as an exact time.
    ping: (p: NonNullable<RadioAnchor["p95"]>) => t(`${K}.${p.over ? "ping_over" : "ping_up_to"}`, { ms: whole.format(p.ms) }),
    when: (v: number) => new Date(v * 1000).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" }),
  };
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-on-surface-variant text-xs font-medium text-pretty">{label}</dt>
      <dd className="flex flex-col text-sm font-semibold tabular-nums">
        {value}
        {sub ? <span className="text-on-surface-variant text-xs font-medium">{sub}</span> : null}
      </dd>
    </div>
  );
}

function AnchorRow({ row, band, current }: { row: RadioAnchor; band: string | null; current: boolean }) {
  const { t, n, pct, lossPct, ping, when } = useFormat();
  const [open, setOpen] = useState(false);
  const panel = useId();
  const cell = cellText(row.cell.key, t);
  const share = anchorShare(row, band);
  return (
    <li className={CELL_ROW}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {row.cell.band ? <Tag variant="lte">{row.cell.band}</Tag> : null}
            <span className="text-sm font-semibold tabular-nums">{cell}</span>
            {row.earfcn !== null ? (
              <span className="text-on-surface-variant text-xs tabular-nums">EARFCN {row.earfcn}</span>
            ) : null}
            {current ? (
              <Badge variant="info">
                <CircleDotIcon className="size-3" aria-hidden />
                {t(`${K}.current`)}
              </Badge>
            ) : null}
            {!row.nsa_known ? (
              <Badge variant="muted">
                <CircleHelpIcon className="size-3" aria-hidden />
                {t(`${K}.limited`)}
              </Badge>
            ) : null}
          </span>
          <span className="text-on-surface-variant flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
            {row.nr.length === 0
              ? t(`${K}.no_nr`)
              : row.nr.map((x) => (
                  <span key={`${x.band}/${x.arfcn}`} className="inline-flex items-center gap-1.5">
                    <Tag variant="nr">{bandText(x.band)}</Tag>
                    {x.arfcn !== null ? `NR-ARFCN ${x.arfcn}` : null}
                  </span>
                ))}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="pointer-coarse:h-11"
          aria-expanded={open}
          aria-controls={open ? panel : undefined}
          aria-label={`${t(`${K}.details`)}: ${[row.cell.band, cell].filter(Boolean).join(", ")}`}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="hidden @lg/card:inline">{t(`${K}.details`)}</span>
          <ChevronDownIcon className={cn("size-4", CHEVRON, open && "rotate-180")} aria-hidden />
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl/card:grid-cols-4">
        <Metric
          label={band ? t(`${K}.with_band`, { band: bandText(band) }) : t(`${K}.with_any`)}
          value={share === null ? t(`${K}.unknown`) : pct(share)}
          sub={t(`${K}.of_minutes`, { part: n(anchorNrMinutes(row, band)), all: n(row.minutes) })}
        />
        <Metric
          label={t(`${K}.ping`)}
          value={row.p95 && row.p95_count >= 20 ? ping(row.p95) : t(`${K}.few_pings`, { n: n(row.p95_count) })}
        />
        <Metric
          label={t(`${K}.unanswered`)}
          value={row.pings > 0 ? lossPct(row) : t(`${K}.no_pings`)}
          sub={row.pings > 0 ? t(`${K}.of_pings`, { part: n(row.lost), all: n(row.pings) }) : undefined}
        />
        <Metric label={t(`${K}.sessions`)} value={n(row.sessions)} />
      </dl>
      {open ? (
        <div id={panel} className="flex flex-col gap-2">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl/card:grid-cols-4">
            <Metric label={t(`${K}.cell_number`)} value={row.cell.cell} />
            <Metric label={t(`${K}.last`)} value={when(row.last)} />
            {row.nr.map((x) => (
              <Metric
                key={`${x.band}/${x.arfcn}`}
                label={x.arfcn === null ? bandText(x.band) : `${bandText(x.band)}, NR-ARFCN ${x.arfcn}`}
                value={t(`${K}.minutes`, { n: n(x.minutes) })}
              />
            ))}
          </dl>
          {!row.nsa_known ? (
            <p className="text-on-surface-variant max-w-prose text-xs text-pretty">{t(`${K}.limited_note`)}</p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Verdict({ v, band }: { v: AnchorVerdict; band: string | null }) {
  const { t, n, pct, lossPct, ping } = useFormat();
  const what = band ? bandText(band) : "5G";
  if (v.kind !== "more") {
    return (
      <p className="max-w-prose text-sm text-pretty">
        {v.kind === "alike" ? t(`${K}.alike`, { band: what, n: n(v.minutes) }) : t(`${K}.not_enough`)}
      </p>
    );
  }
  const { best, other } = v;
  // The same cell on two channels needs the channel to be told apart.
  const same = best.cell.key === other.cell.key && best.cell.band === other.cell.band;
  const name = (r: RadioAnchor) =>
    [r.cell.band, cellText(r.cell.key, t), same && r.earfcn !== null ? `EARFCN ${r.earfcn}` : null].filter(Boolean).join(", ");
  return (
    <div className="bg-primary-container text-on-primary-container flex flex-col gap-1.5 rounded-card px-4 py-3 text-sm text-pretty tabular-nums">
      <p className="font-semibold">
        {t(`${K}.more`, {
          band: what,
          best: name(best),
          other: name(other),
          bestShare: pct(v.bestShare),
          otherShare: pct(v.otherShare),
        })}
      </p>
      {v.slower && best.p95 && other.p95 ? (
        <p>{t(`${K}.slower`, { best: ping(best.p95), other: ping(other.p95) })}</p>
      ) : null}
      {v.lossier ? <p>{t(`${K}.lossier`, { best: lossPct(best), other: lossPct(other) })}</p> : null}
      <p>{t(`${K}.basis`, { n: n(v.minutes) })}</p>
    </div>
  );
}

function AnchorsBody({ range }: { range: RadioRange }) {
  const { t, n, when } = useFormat();
  const { data, error, isLoading, refresh } = useRadioEvents("anchors", { range, limit: 100 });
  const { data: modem } = useModemStatus();
  const [picked, setPicked] = useState(ALL);
  const [all, setAll] = useState(false);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-10 rounded-pill" />
        <Skeleton className="h-28 rounded-card" />
        <Skeleton className="h-28 rounded-card" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="text-on-surface-variant inline-flex items-center gap-1.5">
          <AlertCircleIcon className="size-4 flex-none" aria-hidden />
          {t(`${K}.failed`)}
        </span>
        <Button type="button" variant="tonal-neutral" size="sm" className="pointer-coarse:h-11" onClick={refresh}>
          {t("longHistory.page.retry")}
        </Button>
      </div>
    );
  }

  const bands = anchorBands(data.rows);
  const band = bands.includes(picked) ? picked : null;
  const lte = modem?.network?.type === "LTE" || modem?.network?.type === "5G-NSA" ? modem.lte : null;
  const serving =
    lte?.cell_id && modem?.network.mcc && modem.network.mnc
      ? `${modem.network.mcc}-${modem.network.mnc}-${lte.cell_id}`
      : null;
  const isCurrent = (r: RadioAnchor) =>
    r.cell.key === serving && (r.earfcn === null || !lte?.earfcn || r.earfcn === lte.earfcn);
  const rows = all ? data.rows : data.rows.slice(0, FIRST_ROWS);

  return (
    <>
      {!data.enabled ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <Badge variant="muted">
            <PowerOffIcon className="size-3" aria-hidden />
            {t(`${K}.off`)}
          </Badge>
          <span className="text-on-surface-variant">{t(`${K}.off_note`)}</span>
          <Link href="/monitoring/usage" className={cn(LINK, "text-primary-on-surface font-medium")}>
            {t(`${K}.off_link`)}
          </Link>
        </p>
      ) : null}
      {data.rows.length === 0 ? (
        <p className="text-on-surface-variant max-w-prose text-sm text-pretty">{t(`${K}.empty`)}</p>
      ) : (
        <>
          {bands.length > 0 ? (
            <>
              <SegmentedField
                value={band ?? ALL}
                onValueChange={setPicked}
                options={[
                  { value: ALL, label: t(`${K}.all_bands`) },
                  ...bands.map((b) => ({ value: b, label: bandText(b), numeric: true })),
                ]}
                ariaLabel={t(`${K}.choose`)}
                breakpoint="lg"
                glyph={glyph}
              />
              <Verdict v={compareAnchors(data.rows, band)} band={band} />
            </>
          ) : (
            <p className="max-w-prose text-sm text-pretty">{t(`${K}.no_nr_at_all`)}</p>
          )}
          <ul className="flex flex-col gap-[0.3125rem]">
            {rows.map((r) => (
              <AnchorRow key={rowKey(r)} row={r} band={band} current={isCurrent(r)} />
            ))}
          </ul>
          {data.rows.length > FIRST_ROWS ? (
            <Button
              type="button"
              variant="tonal-neutral"
              size="action"
              className="self-start"
              aria-expanded={all}
              onClick={() => setAll((v) => !v)}
            >
              {all ? t(`${K}.fewer`) : t(`${K}.show_all`, { n: n(data.rows.length) })}
            </Button>
          ) : null}
        </>
      )}
      <div className="text-on-surface-variant flex max-w-prose flex-col gap-1 text-xs text-pretty tabular-nums">
        {data.rows.length > 0 ? <p>{t(`${K}.note_share`)}</p> : null}
        <p>{t(`${K}.note_active`)}</p>
        {data.rows.length > 0 ? <p>{t(`${K}.note_ping`)}</p> : null}
        {data.other_settings_minutes > 0 ? (
          <p>{t(`${K}.other_settings`, { n: n(data.other_settings_minutes) })}</p>
        ) : null}
        {data.since !== null ? <p>{t(`${K}.since`, { when: when(data.since) })}</p> : null}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium">
        <Link href="/cellular/cell-locking/tower-locking" className={cn(LINK, "text-primary-on-surface")}>
          {t("longHistory.advisor.lock_tower")}
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
        <Link href="/cellular/cell-locking" className={cn(LINK, "text-primary-on-surface")}>
          {t("longHistory.advisor.lock_band")}
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
      </div>
    </>
  );
}

/** "5G NSA anchors": closed by default, and nothing is asked before it is opened. */
export function AnchorsCard({ range, className, pad }: { range: RadioRange; className: string; pad: string }) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const label = t(`${K}.${open ? "hide" : "show"}`);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Card className={className}>
        <CardHeader className={pad}>
          <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
          <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
          <CardAction>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="tonal-neutral" size="action" aria-label={`${label}: ${t(`${K}.title`)}`}>
                {label}
                <ChevronDownIcon className={cn("size-4", CHEVRON, open && "rotate-180")} aria-hidden />
              </Button>
            </CollapsibleTrigger>
          </CardAction>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className={cn(pad, "flex flex-col gap-4")}>
            <AnchorsBody range={range} />
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
