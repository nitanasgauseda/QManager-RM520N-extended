"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircleIcon, CheckIcon, ClockIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import {
  useOperatorReport,
  type OperatorReport,
  type ReportCell,
  type ReportEvent,
  type ReportRange,
} from "@/hooks/use-operator-report";
import { cn } from "@/lib/utils";
import { checkVerdict, LTE_BW_MHZ, slowRanges } from "./derive";

const K = "operator_report";
const CARD = "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm";
const PAD = "px-7";
const ROW = "flex items-center justify-between gap-4 rounded-pill bg-surface-container px-4 py-[0.6875rem]";
const ROW_LABEL = "min-w-0 text-[0.8125rem] font-semibold leading-5 text-on-surface-variant";
const ROW_VALUE = "shrink-0 text-right text-[0.8125rem] font-semibold leading-5 tabular-nums";
const NOTE = "text-on-surface-variant text-sm text-pretty";

const glyph = (className: string) => <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />;

type T = (k: string, o?: Record<string, unknown>) => string;

function fmtDur(s: number, t: T) {
  const m = Math.round(s / 60);
  if (s < 60) return t("outages.dur_s", { n: Math.round(s) });
  if (m < 60) return t("outages.dur_m", { n: m });
  return t("outages.dur_hm", { h: Math.floor(m / 60), m: m % 60 });
}

const fmtTime = (epoch: number, lang: string) =>
  new Date(epoch * 1000).toLocaleString(lang, { dateStyle: "short", timeStyle: "short" });
const pct = (part: number, whole: number) => Math.round((part * 100) / whole);
const mbit = (kbit: number | null) => (kbit === null ? "—" : `${Math.round(kbit / 100) / 10} Mbit/s`);

function Head({ title, description }: { title: string; description: string }) {
  return (
    <CardHeader className={PAD}>
      <CardTitle className="text-lg leading-tight">{title}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{description}</CardDescription>
    </CardHeader>
  );
}

function SummaryCard({ d }: { d: OperatorReport }) {
  const { t, i18n } = useTranslation("common");
  const s = d.stats;
  const judged = s ? s.real + s.lte_only : 0;
  const off = t(`${K}.off`);
  const slow = slowRanges(d.latency.hours);
  const rows: [string, string][] = [
    ["shown", !d.sources.history ? off : s && s.minutes > 0 ? `${pct(s.shown, s.minutes)} %` : "—"],
    ["used", !d.sources.history ? off : s && judged > 0 ? `${pct(s.real, judged)} %` : "—"],
    ["anchors", !d.sources.history ? off : s && s.minutes > 0 ? String(s.anchor_changes) : "—"],
    ["slow", !d.sources.history ? off : slow || "—"],
    ["qos", String(d.counts.qos)],
    ["cell", d.sources.cells ? String(d.counts.cell) : off],
    ["guard", d.sources.cells ? String(d.counts.guard) : off],
    ["ip", d.sources.ip ? String(d.counts.ip) : off],
    [
      "outages",
      d.outages.count > 0
        ? t(`${K}.summary.outages_value`, { n: d.outages.count, dur: fmtDur(d.outages.down_s, t) })
        : "0",
    ],
    ["radio", String(d.counts.radio)],
    ["boot", String(d.counts.boot)],
  ];
  return (
    <Card className={CARD}>
      <Head title={t(`${K}.summary.title`)} description={t(`${K}.summary.description`)} />
      <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
        {rows.map(([key, value]) => (
          <div key={key} className={ROW}>
            <span className={ROW_LABEL}>{t(`${K}.summary.${key}`)}</span>
            <span className={ROW_VALUE}>{value}</span>
          </div>
        ))}
        {/* The log starts with this version: a zero before that is not a finding. */}
        {d.log_since !== null && d.log_since > d.start ? (
          <p className={cn(NOTE, "mt-2")}>{t(`${K}.summary.since`, { time: fmtTime(d.log_since, i18n.language) })}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function CheckCard({ d }: { d: OperatorReport }) {
  const { t, i18n } = useTranslation("common");
  const s = d.stats;
  const judged = s ? s.real + s.lte_only : 0;
  const verdict = checkVerdict(s);
  const used = judged > 0 && s ? pct(s.real, judged) : null;
  return (
    <Card className={CARD}>
      <Head title={t(`${K}.check.title`)} description={t(`${K}.check.description`)} />
      <CardContent className={cn(PAD, "flex flex-col gap-4")}>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="text-3xl font-bold tabular-nums">{used === null ? "—" : `${used} %`}</span>
          <Badge variant={!d.sources.history ? "muted" : verdict === "good" ? "success" : verdict === "few" ? "muted" : "warning"}>
            {verdict === "good" ? (
              <CheckIcon className="size-3" aria-hidden />
            ) : verdict === "few" ? (
              <ClockIcon className="size-3" aria-hidden />
            ) : (
              <TriangleAlertIcon className="size-3" aria-hidden />
            )}
            {d.sources.history ? t(`${K}.check.verdict.${verdict}`) : t(`${K}.off`)}
          </Badge>
        </div>
        {s && judged > 0 ? (
          <>
            <div className="bg-surface-container flex h-3 overflow-hidden rounded-pill" aria-hidden="true">
              <div className="bg-primary" style={{ width: `${(s.real / judged) * 100}%` }} />
              <div className="bg-lte" style={{ width: `${(s.lte_only / judged) * 100}%` }} />
            </div>
            <div className="flex flex-col gap-[0.3125rem]">
              <div className={ROW}>
                <span className={cn(ROW_LABEL, "flex items-center gap-2")}>
                  <span className="bg-primary size-2 shrink-0 rounded-pill" aria-hidden />
                  {t(`${K}.check.real`)}
                </span>
                <span className={ROW_VALUE}>{t("outages.dur_m", { n: s.real })}</span>
              </div>
              <div className={ROW}>
                <span className={cn(ROW_LABEL, "flex items-center gap-2")}>
                  <span className="bg-lte size-2 shrink-0 rounded-pill" aria-hidden />
                  {t(`${K}.check.lte_only`)}
                </span>
                <span className={ROW_VALUE}>{t("outages.dur_m", { n: s.lte_only })}</span>
              </div>
              {s.nr_share !== null ? (
                <div className={ROW}>
                  <span className={ROW_LABEL}>{t(`${K}.check.share`)}</span>
                  <span className={ROW_VALUE}>{s.nr_share} %</span>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
        <p className={NOTE}>{t(d.sources.history ? `${K}.check.note` : `${K}.history_off`)}</p>
        {s?.measured_since && s.measured_since > d.start + 7200 ? (
          <p className={NOTE}>{t(`${K}.check.since`, { time: fmtTime(s.measured_since, i18n.language) })}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function HoursCard({ d }: { d: OperatorReport }) {
  const { t } = useTranslation("common");
  const byHour = new Map(d.latency.hours.map((h) => [h.h, h]));
  const max = Math.max(1, ...d.latency.hours.map((h) => h.ms));
  const slow = slowRanges(d.latency.hours);
  return (
    <Card className={CARD}>
      <Head title={t(`${K}.hours.title`)} description={t(`${K}.hours.description`)} />
      <CardContent className={cn(PAD, "flex flex-col gap-3")}>
        <div className="flex h-32 items-end gap-[3px]" role="img" aria-label={t(`${K}.hours.title`)}>
          {Array.from({ length: 24 }, (_, h) => {
            const v = byHour.get(h);
            return (
              <div
                key={h}
                className="bg-surface-container flex h-full min-w-0 flex-1 items-end overflow-hidden rounded-[3px]"
                title={v ? t(`${K}.hours.bar`, { h, ms: Math.round(v.ms) }) : undefined}
              >
                {v ? (
                  <div
                    className={cn("w-full rounded-[3px]", v.slow ? "bg-warning" : "bg-on-surface-variant/60")}
                    style={{ height: `${(v.ms / max) * 100}%` }}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="text-on-surface-variant flex justify-between text-xs tabular-nums">
          <span>0</span>
          <span>6</span>
          <span>12</span>
          <span>18</span>
          <span>23</span>
        </div>
        <p className={NOTE}>
          {!d.sources.history
            ? t(`${K}.history_off`)
            : d.latency.median_ms === null
            ? t(`${K}.hours.few`)
            : slow
              ? t(`${K}.hours.slow`, { hours: slow, ms: Math.round(d.latency.median_ms) })
              : t(`${K}.hours.even`, { ms: Math.round(d.latency.median_ms) })}
        </p>
      </CardContent>
    </Card>
  );
}

function eventText(e: ReportEvent, t: T): string {
  if (e.kind === "guard") return e.f[0] ?? "";
  if (e.kind === "cell") {
    const [enb, , what, from, to] = e.f;
    const val = (v: string) => (what === "bw" ? `${LTE_BW_MHZ[Number(v)] ?? "?"} MHz` : v);
    return t(`${K}.events.cell.${what}`, { enb, from: val(from), to: val(to) });
  }
  if (e.kind === "qos") {
    return e.changed
      .map((c) =>
        c === "class"
          ? t(`${K}.events.qos.class`, { from: e.from.class ?? "—", to: e.to.class ?? "—" })
          : c === "dl"
            ? t(`${K}.events.qos.dl`, { from: mbit(e.from.dl), to: mbit(e.to.dl) })
            : t(`${K}.events.qos.ul`, { from: mbit(e.from.ul), to: mbit(e.to.ul) }),
      )
      .join("; ");
  }
  return t(`${K}.events.${e.kind}`);
}

function EventsCard({ d }: { d: OperatorReport }) {
  const { t, i18n } = useTranslation("common");
  return (
    <Card className={CARD}>
      <Head title={t(`${K}.events.title`)} description={t(`${K}.events.description`)} />
      <CardContent className={cn(PAD, "flex max-h-[32rem] flex-col gap-[0.3125rem] overflow-y-auto")}>
        {d.events.length === 0 ? (
          <p className={NOTE}>{t(`${K}.events.none`)}</p>
        ) : (
          d.events.map((e, i) => (
            <div key={`${e.at}-${e.kind}-${i}`} className="bg-surface-container flex flex-col gap-0.5 rounded-tile px-4 py-2.5">
              <span className="text-sm font-semibold text-pretty">{eventText(e, t)}</span>
              <span className="text-on-surface-variant text-xs tabular-nums">{fmtTime(e.at, i18n.language)}</span>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

function CellProfile({ c, minutes }: { c: ReportCell; minutes: number }) {
  const { t, i18n } = useTranslation("common");
  const facts: [string, string | null][] = [
    ["time", minutes > 0 ? `${Math.max(1, pct(c.minutes, minutes))} %` : null],
    ["signal", c.rsrp === null ? null : `${c.rsrp} dBm`],
    ["spread", c.rsrp_min === null ? null : t(`${K}.cells.spread_value`, { from: c.rsrp_min, to: c.rsrp_max })],
    ["sinr", c.sinr === null ? null : `${c.sinr} dB`],
    ["share", c.share === null ? null : `${c.share} %`],
    ["speed", c.busy_mbps === null ? null : `${c.busy_mbps} Mbit/s`],
    ["bandwidth", c.bw === null ? null : `${LTE_BW_MHZ[c.bw]} MHz`],
    ["channel", c.channel === null ? null : String(c.channel)],
    ["tac", c.tac === null ? null : String(c.tac)],
    ["first_seen", c.first_seen === null ? null : new Date(c.first_seen * 1000).toLocaleDateString(i18n.language)],
  ];
  return (
    <div className="bg-surface-container flex flex-col gap-3 rounded-tile p-4">
      <div className="flex flex-wrap items-center gap-2">
        {c.band ? <Tag variant={c.radio === "N" ? "nr" : "lte"}>{c.band}</Tag> : null}
        <span className="text-sm font-semibold tabular-nums">
          {[c.enb ? `eNB ${c.enb}` : "", c.pci ? `PCI ${c.pci}` : ""].filter(Boolean).join(", ")}
        </span>
      </div>
      <dl className="flex flex-col gap-1.5">
        {facts.map(([key, value]) =>
          value === null ? null : (
            <div key={key} className="flex items-baseline justify-between gap-4 text-[0.8125rem]">
              <dt className="text-on-surface-variant">{t(`${K}.cells.${key}`)}</dt>
              <dd className="text-right font-semibold tabular-nums">{value}</dd>
            </div>
          ),
        )}
      </dl>
    </div>
  );
}

function CellsCard({ d }: { d: OperatorReport }) {
  const { t } = useTranslation("common");
  return (
    <Card className={CARD}>
      <Head title={t(`${K}.cells.title`)} description={t(`${K}.cells.description`)} />
      <CardContent className={PAD}>
        {d.cells.length === 0 ? (
          <p className={NOTE}>{t(`${K}.cells.none`)}</p>
        ) : (
          <div className="grid grid-cols-1 items-start gap-3 @2xl/card:grid-cols-2 @5xl/card:grid-cols-3">
            {d.cells.map((c) => (
              <CellProfile key={`${c.radio}-${c.enb}-${c.pci}-${c.band}`} c={c} minutes={d.stats?.minutes ?? 0} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function OperatorReportComponent() {
  const { t } = useTranslation("common");
  const [range, setRange] = useState<ReportRange>("24h");
  const { data, error, refresh } = useOperatorReport(range);
  const ready = data && data.range === range ? data : null;

  return (
    <div className="@container/main flex flex-col gap-5 p-2" aria-busy={!ready && !error}>
      <div className="flex flex-col gap-5 @3xl/main:flex-row @3xl/main:items-end">
        <div className="flex max-w-[41rem] flex-col gap-1.5">
          <h1 className="text-3xl font-bold tracking-[-0.02em]">{t(`${K}.page.title`)}</h1>
          <p className="text-on-surface-variant text-sm leading-relaxed text-pretty">{t(`${K}.page.description`)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 @3xl/main:ml-auto">
          <SegmentedField
            value={range}
            onValueChange={(v) => setRange(v as ReportRange)}
            options={(["24h", "7d", "30d"] as const).map((r) => ({ value: r, label: t(`${K}.range.${r}`) }))}
            ariaLabel={t("outages.range.label")}
            breakpoint="never"
            glyph={glyph}
          />
          <Button type="button" variant="outline" size="action" onClick={() => void refresh()}>
            <RefreshCwIcon className="size-4" aria-hidden />
            {t("outages.page.refresh")}
          </Button>
        </div>
      </div>
      {ready ? (
        <>
          <div className="grid grid-cols-1 items-start gap-5 *:min-w-0 @3xl/main:grid-cols-2">
            <div className="flex flex-col gap-5">
              <SummaryCard d={ready} />
              <HoursCard d={ready} />
            </div>
            <div className="flex flex-col gap-5">
              <CheckCard d={ready} />
              <EventsCard d={ready} />
            </div>
          </div>
          <CellsCard d={ready} />
        </>
      ) : error ? (
        <Card className={CARD}>
          <CardContent className={cn(PAD, "flex flex-col items-start gap-3")}>
            <Badge variant="destructive">
              <AlertCircleIcon className="size-3" aria-hidden />
              {t(`${K}.page.load_failed`)}
            </Badge>
            <Button type="button" variant="tonal-neutral" size="action" onClick={() => void refresh()}>
              {t("outages.page.retry")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 @3xl/main:grid-cols-2">
          <Skeleton className="h-96 rounded-card" />
          <Skeleton className="h-96 rounded-card" />
        </div>
      )}
    </div>
  );
}
