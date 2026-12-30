"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import {
  ActivityIcon,
  AlertCircleIcon,
  ArrowRightIcon,
  CheckIcon,
  CircleDotIcon,
  CloudRainIcon,
  LightbulbIcon,
  RefreshCwIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { HintIcon } from "@/components/ui/hint-icon";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { useChartSeriesMotion } from "@/hooks/use-chart-motion";
import {
  useLongHistory,
  type HistoryCell,
  type HistoryHour,
  type HistoryPointRaw,
  type HistoryRange,
  type LongHistory,
} from "@/hooks/use-insights";
import { cn } from "@/lib/utils";

import { AnchorsCard } from "./anchors-card";
import { WeatherCard } from "./weather-card";
import { PRECIP_AXIS_FLOOR_MM, PRECIP_FILL, PRECIP_OPACITY } from "./weather-shapes";

const K = "longHistory";
const CARD = "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm";
const PAD = "px-7";
const TICK_INK =
  "[&_.recharts-cartesian-axis-tick_text]:fill-on-surface-variant [&_.recharts-cartesian-axis-tick_text]:tabular-nums [&_.recharts-cartesian-axis-tick_text]:text-[0.6875rem] [&_.recharts-cartesian-axis-tick_text]:font-medium";
const RANGES: HistoryRange[] = ["24h", "7d", "30d"];
/** A cell needs this much time on it before the advisor trusts its averages. */
const ADVISOR_MIN_MINUTES = 30;
/** Average SINR gain worth suggesting a lock for. */
const ADVISOR_GAIN_DB = 3;

const glyph = (className: string) => <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />;

function tickFormatter(range: HistoryRange, locale: string) {
  return (v: number) => {
    const d = new Date(v * 1000);
    return range === "24h"
      ? d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString(locale, { day: "numeric", month: "numeric" });
  };
}

function fmtWhen(v: number, locale: string) {
  return new Date(v * 1000).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
}

function fmtHours(minutes: number) {
  return minutes < 90 ? `${minutes} min` : `${(minutes / 60).toFixed(minutes < 600 ? 1 : 0)} h`;
}

function fmtBytes(b: number) {
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1048576).toFixed(1)} MB`;
  return `${(b / 1073741824).toFixed(2)} GB`;
}

type ChartPoint = HistoryPointRaw & { precip?: number };

/** Each signal point takes the nearest hourly rain sample within an hour; null when there is no weather to draw. */
function attachPrecip(data: LongHistory): ChartPoint[] | null {
  const w = data.weather;
  if (!w || w.status !== "ok") return null;
  const samples = w.points
    .filter((p) => typeof p.precip === "number")
    .map((p) => ({ t: p.t > 1e12 ? p.t / 1000 : p.t, mm: p.precip as number }))
    .sort((a, b) => a.t - b.t);
  if (samples.length === 0) return null;
  let j = 0;
  return data.points.map((p) => {
    while (j + 1 < samples.length && Math.abs(samples[j + 1].t - p.t) <= Math.abs(samples[j].t - p.t)) j++;
    const s = samples[j];
    return Math.abs(s.t - p.t) <= 3600 ? { ...p, precip: s.mm } : p;
  });
}

/** Signal over time: one chart per metric so dBm and dB never share an axis. */
function MetricChart({
  data,
  range,
  series,
  unit,
  ariaLabel,
  precip,
}: {
  data: LongHistory;
  range: HistoryRange;
  series: { key: keyof LongHistory["points"][number]; label: string; color: string }[];
  unit: string;
  ariaLabel: string;
  /** Points carrying rain, to draw as bars behind the lines. */
  precip?: ChartPoint[] | null;
}) {
  const { t, i18n } = useTranslation("common");
  const motion = useChartSeriesMotion();
  const present = series.filter((s) => data.points.some((p) => typeof p[s.key] === "number"));
  const rainLabel = t("signalWeather.precip_legend");
  const config = useMemo<ChartConfig>(
    () => ({
      ...Object.fromEntries(present.map((s) => [s.key, { label: s.label, color: s.color }])),
      ...(precip ? { precip: { label: rainLabel, color: PRECIP_FILL } } : {}),
    }),
    [present, precip, rainLabel],
  );
  if (present.length === 0) return null;
  const fmt = tickFormatter(range, i18n.language);
  const points: ChartPoint[] = precip ?? data.points;
  const rainMax = precip ? Math.max(PRECIP_AXIS_FLOOR_MM, ...precip.map((p) => p.precip ?? 0)) : 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-48" role="img" aria-label={ariaLabel}>
        <ChartContainer config={config} className={cn("absolute inset-0 aspect-auto", TICK_INK)}>
          <ComposedChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={fmt}
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={28}
            />
            <YAxis
              yAxisId="main"
              width={44}
              tickLine={false}
              axisLine={false}
              tickMargin={6}
              domain={["auto", "auto"]}
              allowDecimals={false}
            />
            {precip ? <YAxis yAxisId="precip" orientation="right" hide domain={[0, rainMax]} /> : null}
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) => {
                    const t = payload?.[0]?.payload?.t as number | undefined;
                    return t ? fmtWhen(t, i18n.language) : "";
                  }}
                  formatter={(value, name) => (
                    <div className="flex w-full items-center justify-between gap-4">
                      <span className="text-on-surface-variant">{config[name as string]?.label ?? name}</span>
                      <span className="font-semibold tabular-nums">
                        {value} {name === "precip" ? "mm" : unit}
                      </span>
                    </div>
                  )}
                />
              }
            />
            {precip ? (
              <Bar
                yAxisId="precip"
                dataKey="precip"
                fill={PRECIP_FILL}
                fillOpacity={PRECIP_OPACITY}
                radius={[2, 2, 0, 0]}
                {...motion}
              />
            ) : null}
            {present.map((s) => (
              <Line
                key={s.key}
                yAxisId="main"
                dataKey={s.key}
                type="monotone"
                stroke={`var(--color-${s.key})`}
                strokeWidth={2}
                dot={false}
                connectNulls={false}
                {...motion}
              />
            ))}
          </ComposedChart>
        </ChartContainer>
      </div>
      <div className="text-on-surface-variant flex flex-wrap items-center gap-4 text-xs font-medium">
        {present.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-[3px] w-3.5 rounded-pill" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        {precip ? (
          <span className="inline-flex items-center gap-1.5">
            <CloudRainIcon className="size-3.5" aria-hidden />
            {rainLabel}
          </span>
        ) : null}
        <span>{unit}</span>
      </div>
    </div>
  );
}

type PointKey = keyof LongHistory["points"][number];

const hasAny = (data: LongHistory, keys: PointKey[]) =>
  data.points.some((p) => keys.some((k) => typeof p[k] === "number"));

/** A card of optional series: skeleton while loading, an empty state when no point in range carries them. */
function OptionalChartsCard({
  data,
  prefix,
  keys,
  children,
}: {
  data: LongHistory | null;
  prefix: "quality" | "load";
  keys: PointKey[];
  children: ReactNode;
}) {
  const { t } = useTranslation("common");
  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className="text-lg leading-tight">{t(`${K}.${prefix}.title`)}</CardTitle>
        <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.${prefix}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(PAD, "flex flex-col gap-6")}>
        {!data ? (
          <>
            <ChartSkeleton />
            <ChartSkeleton />
          </>
        ) : hasAny(data, keys) ? (
          children
        ) : (
          <div className="flex flex-col items-start gap-2 py-2">
            <Badge variant="info">
              <ActivityIcon className="size-3" aria-hidden />
              {t(`${K}.${prefix}.empty_title`)}
            </Badge>
            <p className="text-on-surface-variant text-sm text-pretty">{t(`${K}.${prefix}.empty`)}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ChartSkeleton() {
  return <Skeleton className="h-48 w-full rounded-tile" />;
}

function cellScore(c: HistoryCell) {
  return c.sinr ?? c.nr_sinr ?? -99;
}

function CellLabel({ c }: { c: HistoryCell }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {c.lband ? <Tag variant="lte">{c.lband}</Tag> : null}
      {c.nband ? <Tag variant="nr">{c.nband}</Tag> : null}
      <span className="text-on-surface-variant text-xs tabular-nums">
        {c.enb ? `eNB ${c.enb}` : ""}
        {c.pci ? ` · PCI ${c.pci}` : ""}
      </span>
    </span>
  );
}

function AdvisorCard({ data, locale }: { data: LongHistory | null; locale: string }) {
  const { t } = useTranslation("common");
  if (!data) {
    return (
      <Card className={CARD}>
        <CardHeader className={PAD}>
          <CardTitle className="text-lg leading-tight">{t(`${K}.advisor.title`)}</CardTitle>
          <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.advisor.description`)}</CardDescription>
        </CardHeader>
        <CardContent className={cn(PAD, "flex flex-col gap-2")}>
          <Skeleton className="h-14 rounded-card" />
          <Skeleton className="h-14 rounded-card" />
        </CardContent>
      </Card>
    );
  }
  const cells = data.cells.filter((c) => c.minutes >= ADVISOR_MIN_MINUTES);
  const current = data.cells.reduce<HistoryCell | null>((a, c) => (!a || c.last > a.last ? c : a), null);
  const best = cells.reduce<HistoryCell | null>((a, c) => (!a || cellScore(c) > cellScore(a) ? c : a), null);
  const suggest =
    best && current && best !== current && cellScore(best) - cellScore(current) >= ADVISOR_GAIN_DB ? best : null;
  const sorted = [...cells].sort((a, b) => cellScore(b) - cellScore(a));

  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className="text-lg leading-tight">{t(`${K}.advisor.title`)}</CardTitle>
        <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.advisor.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
        {sorted.length === 0 ? (
          <p className="text-on-surface-variant py-4 text-sm text-pretty">{t(`${K}.advisor.empty`)}</p>
        ) : (
          <>
            {suggest ? (
              <div className="bg-primary-container text-on-primary-container mb-2 flex flex-col gap-2 rounded-card px-4 py-3">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <LightbulbIcon className="size-4 flex-none" aria-hidden />
                  {t(`${K}.advisor.suggest_title`)}
                </span>
                <span className="text-sm text-pretty">
                  {t(`${K}.advisor.suggest_body`, {
                    cell: [suggest.lband, suggest.nband].filter(Boolean).join(" + ") + (suggest.pci ? ` PCI ${suggest.pci}` : ""),
                    gain: (cellScore(suggest) - cellScore(current!)).toFixed(1),
                  })}
                </span>
                <span className="flex flex-wrap gap-3 text-sm font-medium">
                  <Link href="/cellular/cell-locking" className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
                    {t(`${K}.advisor.lock_band`)}
                    <ArrowRightIcon className="size-3.5" aria-hidden />
                  </Link>
                  <Link
                    href="/cellular/cell-locking/tower-locking"
                    className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
                  >
                    {t(`${K}.advisor.lock_tower`)}
                    <ArrowRightIcon className="size-3.5" aria-hidden />
                  </Link>
                </span>
              </div>
            ) : current && best === current ? (
              <div className="mb-2 flex">
                <Badge variant="success">
                  <CheckIcon className="size-3" aria-hidden />
                  {t(`${K}.advisor.on_best`)}
                </Badge>
              </div>
            ) : null}
            {sorted.slice(0, 8).map((c) => (
              <div
                key={`${c.net}|${c.lband}|${c.pci}|${c.enb}|${c.nband}`}
                className="bg-surface-container flex flex-col gap-2 rounded-card px-4 py-3 @lg/card:flex-row @lg/card:items-center @lg/card:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <CellLabel c={c} />
                  <span className="text-on-surface-variant text-xs tabular-nums">
                    {t(`${K}.advisor.time_on`, { time: fmtHours(c.minutes) })} · {fmtWhen(c.last, locale)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] font-semibold tabular-nums">
                  {c === current ? (
                    <Badge variant="info">
                      <CircleDotIcon className="size-3" aria-hidden />
                      {t(`${K}.advisor.current`)}
                    </Badge>
                  ) : null}
                  {typeof c.sinr === "number" ? <span>SINR {c.sinr} dB</span> : null}
                  {typeof c.nr_sinr === "number" ? <span>NR SINR {c.nr_sinr} dB</span> : null}
                  {typeof c.rsrp === "number" ? <span className="text-on-surface-variant">{c.rsrp} dBm</span> : null}
                  {typeof c.busy_dl_mbps === "number" ? (
                    <span className="text-on-surface-variant">↓ {c.busy_dl_mbps} Mbps</span>
                  ) : null}
                </div>
              </div>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function hourLabel(h: number, locale: string) {
  const d = new Date(2000, 0, 1, h, 0);
  return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

type HourSlot = { h: number; avg: number | null; busy: number; share: number | null };

/** Average download speed by local hour of day; hours with no traffic stay as empty slots. */
function SpeedByHourCard({ data, locale }: { data: LongHistory | null; locale: string }) {
  const { t } = useTranslation("common");
  const motion = useChartSeriesMotion();
  const hours: HistoryHour[] = data?.hours ?? [];
  const slots: HourSlot[] = Array.from({ length: 24 }, (_, h) => {
    const row = hours.find((x) => x.h === h);
    return {
      h,
      avg: row ? row.avg_dl_mbps : null,
      busy: row ? row.busy_minutes : 0,
      share: typeof row?.avg_share_pct === "number" ? row.avg_share_pct : null,
    };
  });
  const filled = slots.filter((s): s is HourSlot & { avg: number } => s.avg !== null);
  const fastest = filled.reduce<(typeof filled)[number] | null>((a, s) => (!a || s.avg > a.avg ? s : a), null);
  const slowest = filled.reduce<(typeof filled)[number] | null>((a, s) => (!a || s.avg < a.avg ? s : a), null);
  const shared = slots.filter((s): s is HourSlot & { share: number } => s.share !== null);
  // The lowest share is the hour the cell is most crowded.
  const busiest = shared.reduce<(typeof shared)[number] | null>((a, s) => (!a || s.share < a.share ? s : a), null);
  const config = {
    avg: { label: t(`${K}.hours.avg`), color: "var(--downlink)" },
    share: { label: t(`${K}.hours.share`), color: "var(--on-surface-variant)" },
  } satisfies ChartConfig;
  const fmt = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));

  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className="text-lg leading-tight">{t(`${K}.hours.title`)}</CardTitle>
        <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.hours.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(PAD, "flex flex-col gap-4")}>
        {!data ? (
          <ChartSkeleton />
        ) : filled.length === 0 ? (
          <div className="flex flex-col items-start gap-2 py-2">
            <Badge variant="info">
              <ActivityIcon className="size-3" aria-hidden />
              {t(`${K}.hours.empty_title`)}
            </Badge>
            <p className="text-on-surface-variant text-sm text-pretty">{t(`${K}.hours.empty`)}</p>
          </div>
        ) : (
          <>
            {(fastest && slowest && fastest !== slowest) || busiest ? (
              <div className="flex flex-wrap gap-x-8 gap-y-2">
                {fastest && slowest && fastest !== slowest
                  ? [
                      { key: "fastest", s: fastest },
                      { key: "slowest", s: slowest },
                    ].map(({ key, s }) => (
                      <div key={key} className="flex flex-col">
                        <span className="text-on-surface-variant text-[0.6875rem] font-semibold tracking-[0.09em] uppercase">
                          {t(`${K}.hours.${key}`)}
                        </span>
                        <span className="text-xl font-bold tabular-nums">
                          {t(`${K}.hours.at`, { time: hourLabel(s.h, locale), speed: fmt(s.avg) })}
                        </span>
                      </div>
                    ))
                  : null}
                {busiest ? (
                  <div className="flex flex-col">
                    <span className="text-on-surface-variant text-[0.6875rem] font-semibold tracking-[0.09em] uppercase">
                      {t(`${K}.hours.busiest`)}
                    </span>
                    <span className="text-xl font-bold tabular-nums">
                      {t(`${K}.hours.share_at`, { time: hourLabel(busiest.h, locale), pct: Math.round(busiest.share) })}
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="relative h-48" role="img" aria-label={t(`${K}.hours.aria`)}>
              <ChartContainer config={config} className={cn("absolute inset-0 aspect-auto", TICK_INK)}>
                <BarChart data={slots} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap={3}>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="h"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    interval={2}
                    tickFormatter={(h: number) => hourLabel(h, locale)}
                  />
                  <YAxis width={44} tickLine={false} axisLine={false} tickMargin={6} allowDecimals={false} />
                  <ChartTooltip
                    cursor={false}
                    content={
                      <ChartTooltipContent
                        hideIndicator
                        labelFormatter={(_, payload) => {
                          const h = payload?.[0]?.payload?.h as number | undefined;
                          return h === undefined ? "" : `${hourLabel(h, locale)}–${hourLabel((h + 1) % 24, locale)}`;
                        }}
                        formatter={(_value, _name, item) => {
                          const slot = item.payload as HourSlot;
                          return slot.avg === null ? (
                            <span className="text-on-surface-variant">{t(`${K}.hours.no_traffic`)}</span>
                          ) : (
                            <div className="flex w-full flex-col gap-0.5">
                              <span className="font-semibold tabular-nums">{fmt(slot.avg)} Mbps</span>
                              <span className="text-on-surface-variant tabular-nums">
                                {t(`${K}.hours.busy`, { time: fmtHours(slot.busy) })}
                              </span>
                              {slot.share !== null ? (
                                <span className="text-on-surface-variant tabular-nums">
                                  {t(`${K}.hours.share_tip`, { pct: Math.round(slot.share) })}
                                </span>
                              ) : null}
                            </div>
                          );
                        }}
                      />
                    }
                  />
                  <Bar
                    dataKey="avg"
                    fill="var(--color-avg)"
                    radius={[4, 4, 0, 0]}
                    background={{ fill: "var(--surface-container)", radius: 4 }}
                    {...motion}
                  />
                </BarChart>
              </ChartContainer>
            </div>
            {busiest ? (
              <div className="relative h-14" role="img" aria-label={t(`${K}.hours.share_aria`)}>
                <ChartContainer config={config} className="absolute inset-0 aspect-auto">
                  <BarChart data={slots} margin={{ top: 4, right: 12, bottom: 0, left: 0 }} barCategoryGap={3}>
                    <XAxis dataKey="h" hide />
                    <YAxis width={44} domain={[0, 100]} tick={false} tickLine={false} axisLine={false} />
                    <ChartTooltip
                      cursor={false}
                      content={
                        <ChartTooltipContent
                          hideIndicator
                          labelFormatter={(_, payload) => {
                            const h = payload?.[0]?.payload?.h as number | undefined;
                            return h === undefined ? "" : `${hourLabel(h, locale)}–${hourLabel((h + 1) % 24, locale)}`;
                          }}
                          formatter={(_value, _name, item) => {
                            const slot = item.payload as HourSlot;
                            return slot.share === null ? (
                              <span className="text-on-surface-variant">{t(`${K}.hours.no_traffic`)}</span>
                            ) : (
                              <span className="font-semibold tabular-nums">
                                {t(`${K}.hours.share_tip`, { pct: Math.round(slot.share) })}
                              </span>
                            );
                          }}
                        />
                      }
                    />
                    <Bar
                      dataKey="share"
                      fill="var(--color-share)"
                      radius={[3, 3, 0, 0]}
                      background={{ fill: "var(--surface-container)", radius: 3 }}
                      {...motion}
                    />
                  </BarChart>
                </ChartContainer>
              </div>
            ) : null}
            <span className="text-on-surface-variant text-xs font-medium">{t(`${K}.hours.legend`)}</span>
            {busiest ? (
              <span className="text-on-surface-variant text-xs font-medium">{t(`${K}.hours.share_legend`)}</span>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function SignalHistoryComponent() {
  const { t, i18n } = useTranslation("common");
  const [range, setRange] = useState<HistoryRange>("24h");
  const h = useLongHistory(range);
  const data = h.data;

  const header = (
    <div className="flex flex-col gap-5 @3xl/main:flex-row @3xl/main:items-end">
      <div className="flex max-w-[41rem] flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-[-0.02em]">{t(`${K}.page.title`)}</h1>
        <p className="text-on-surface-variant text-sm leading-relaxed text-pretty">{t(`${K}.page.description`)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 @3xl/main:ml-auto">
        <SegmentedField
          value={range}
          onValueChange={(v) => setRange(v as HistoryRange)}
          options={RANGES.map((r) => ({ value: r, label: t(`${K}.range.${r}`), numeric: true }))}
          ariaLabel={t(`${K}.range.label`)}
          breakpoint="never"
          glyph={glyph}
        />
        <Button type="button" variant="outline" size="action" onClick={() => void h.refresh()}>
          <RefreshCwIcon className="size-4" aria-hidden />
          {t(`${K}.page.refresh`)}
        </Button>
      </div>
    </div>
  );

  const empty = data && data.points.length === 0;
  const precip = useMemo(() => (data ? attachPrecip(data) : null), [data]);
  const totals = data
    ? data.points.reduce((a, p) => ({ rx: a.rx + p.rx_bytes, tx: a.tx + p.tx_bytes }), { rx: 0, tx: 0 })
    : null;

  return (
    <div className="@container/main flex flex-col gap-5 p-2">
      {header}
      {h.error && !data ? (
        <Card className={CARD}>
          <CardContent className={cn(PAD, "flex flex-col items-start gap-3")}>
            <Badge variant="destructive">
              <AlertCircleIcon className="size-3" aria-hidden />
              {t(`${K}.errors.load_failed`)}
            </Badge>
            <Button type="button" variant="tonal-neutral" size="action" onClick={() => void h.refresh()}>
              {t(`${K}.page.retry`)}
            </Button>
          </CardContent>
        </Card>
      ) : empty ? (
        <Card className={CARD}>
          <CardContent className={cn(PAD, "flex flex-col items-start gap-3 py-4")}>
            <Badge variant="info">
              <ActivityIcon className="size-3" aria-hidden />
              {t(`${K}.empty.title`)}
            </Badge>
            <p className="text-on-surface-variant text-sm text-pretty">{t(`${K}.empty.description`)}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 *:min-w-0 @5xl/main:grid-cols-2">
          <Card className={CARD}>
            <CardHeader className={PAD}>
              <CardTitle className="text-lg leading-tight">{t(`${K}.signal.title`)}</CardTitle>
              <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.signal.description`)}</CardDescription>
            </CardHeader>
            <CardContent className={cn(PAD, "flex flex-col gap-6")}>
              {data ? (
                <>
                  <MetricChart
                    data={data}
                    range={range}
                    unit="dBm"
                    precip={precip}
                    ariaLabel={t(`${K}.signal.rsrp_aria`)}
                    series={[
                      { key: "lrsrp", label: "LTE RSRP", color: "var(--chart-lte)" },
                      { key: "nrsrp", label: "5G RSRP", color: "var(--chart-nr)" },
                    ]}
                  />
                  <MetricChart
                    data={data}
                    range={range}
                    unit="dB"
                    precip={precip}
                    ariaLabel={t(`${K}.signal.sinr_aria`)}
                    series={[
                      { key: "lsinr", label: "LTE SINR", color: "var(--chart-lte)" },
                      { key: "nsinr", label: "5G SINR", color: "var(--chart-nr)" },
                    ]}
                  />
                </>
              ) : (
                <>
                  <ChartSkeleton />
                  <ChartSkeleton />
                </>
              )}
            </CardContent>
          </Card>

          <Card className={CARD}>
            <CardHeader className={PAD}>
              <CardTitle className="text-lg leading-tight">{t(`${K}.traffic.title`)}</CardTitle>
              <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.traffic.description`)}</CardDescription>
            </CardHeader>
            <CardContent className={cn(PAD, "flex flex-col gap-6")}>
              {data && totals ? (
                <>
                  <div className="flex flex-wrap gap-x-8 gap-y-2">
                    <div className="flex flex-col">
                      <span className="text-on-surface-variant text-[0.6875rem] font-semibold tracking-[0.09em] uppercase">
                        {t(`${K}.traffic.downloaded`)}
                      </span>
                      <span className="text-2xl font-bold tabular-nums">{fmtBytes(totals.rx)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-on-surface-variant text-[0.6875rem] font-semibold tracking-[0.09em] uppercase">
                        {t(`${K}.traffic.uploaded`)}
                      </span>
                      <span className="text-2xl font-bold tabular-nums">{fmtBytes(totals.tx)}</span>
                    </div>
                  </div>
                  <MetricChart
                    data={data}
                    range={range}
                    unit="Mbps"
                    ariaLabel={t(`${K}.traffic.aria`)}
                    series={[
                      { key: "dl_mbps", label: t(`${K}.traffic.download`), color: "var(--downlink)" },
                      { key: "ul_mbps", label: t(`${K}.traffic.upload`), color: "var(--uplink)" },
                    ]}
                  />
                  <MetricChart
                    data={data}
                    range={range}
                    unit="°C"
                    ariaLabel={t(`${K}.traffic.temp_aria`)}
                    series={[
                      { key: "temp", label: t(`${K}.traffic.temp_avg`), color: "var(--on-surface-variant)" },
                      { key: "temp_max", label: t(`${K}.traffic.temp_max`), color: "var(--warning)" },
                    ]}
                  />
                </>
              ) : (
                <>
                  <Skeleton className="h-12 w-48 rounded-inline" />
                  <ChartSkeleton />
                  <ChartSkeleton />
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {!empty && !(h.error && !data) ? (
        <div className="grid grid-cols-1 gap-5 *:min-w-0 @5xl/main:grid-cols-2">
          <OptionalChartsCard data={data} prefix="quality" keys={["latency_ms", "loss_pct"]}>
            {data ? (
              <>
                <MetricChart
                  data={data}
                  range={range}
                  unit="ms"
                  ariaLabel={t(`${K}.quality.latency_aria`)}
                  series={[{ key: "latency_ms", label: t(`${K}.quality.latency`), color: "var(--primary)" }]}
                />
                <MetricChart
                  data={data}
                  range={range}
                  unit="%"
                  ariaLabel={t(`${K}.quality.loss_aria`)}
                  series={[{ key: "loss_pct", label: t(`${K}.quality.loss`), color: "var(--destructive)" }]}
                />
              </>
            ) : null}
          </OptionalChartsCard>
          <OptionalChartsCard data={data} prefix="load" keys={["cpu_pct", "mem_free_mb"]}>
            {data ? (
              <>
                <MetricChart
                  data={data}
                  range={range}
                  unit="%"
                  ariaLabel={t(`${K}.load.cpu_aria`)}
                  series={[{ key: "cpu_pct", label: t(`${K}.load.cpu`), color: "var(--primary)" }]}
                />
                <MetricChart
                  data={data}
                  range={range}
                  unit="MB"
                  ariaLabel={t(`${K}.load.mem_aria`)}
                  series={[{ key: "mem_free_mb", label: t(`${K}.load.mem_free`), color: "var(--on-surface-variant)" }]}
                />
              </>
            ) : null}
          </OptionalChartsCard>
        </div>
      ) : null}

      {!(h.error && !data) ? <WeatherCard history={data} onSaved={() => void h.refresh()} /> : null}

      {!empty && !(h.error && !data) ? <SpeedByHourCard data={data} locale={i18n.language} /> : null}

      {!empty && !(h.error && !data) ? <AdvisorCard data={data} locale={i18n.language} /> : null}

      <AnchorsCard range={range} className={CARD} pad={PAD} />

      {data ? (
        <p className="text-on-surface-variant flex items-center gap-1.5 px-1 text-xs">
          {t(`${K}.storage`, { days: data.days_stored, size: fmtBytes(data.bytes_stored) })}
          <HintIcon label={t(`${K}.storage_hint_label`)}>{t(`${K}.storage_hint`)}</HintIcon>
          <Link href="/monitoring/usage" className="text-primary-on-surface ml-1 font-medium underline-offset-4 hover:underline">
            {t(`${K}.storage_link`)}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
