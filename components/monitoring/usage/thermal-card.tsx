"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckIcon,
  FlameIcon,
  SnowflakeIcon,
  ThermometerIcon,
  ThermometerSunIcon,
} from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis, type TooltipProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";

import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { HintIcon } from "@/components/ui/hint-icon";
import { Input } from "@/components/ui/input";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import {
  THERMAL_RANGES,
  useThermal,
  type ThermalConfig,
  type ThermalRange,
  type ThermalState,
} from "@/hooks/use-thermal";
import { cn } from "@/lib/utils";

const K = "thermal";
const CARD = "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm";
const PAD = "px-7";
const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-field bg-surface-container px-4 py-[0.6875rem] @sm/card:rounded-pill";
const ROW_LABEL = "flex shrink-0 items-center gap-1.5 text-[0.8125rem] font-semibold leading-5 text-on-surface-variant";
const INPUT = "bg-surface h-9 w-20 text-right text-sm tabular-nums aria-invalid:ring-[3px] aria-invalid:ring-destructive/50";
const STAT = "flex min-w-0 flex-col gap-0.5 rounded-field bg-surface-container px-3 py-2.5 @sm/card:px-4";
const STAT_LABEL = "text-on-surface-variant text-xs font-semibold";
const STAT_VALUE = "text-base font-bold tabular-nums @sm/card:text-lg";
const EVENT_ROW =
  "flex flex-col gap-0.5 rounded-field bg-surface-container px-4 py-2 @lg/card:flex-row @lg/card:items-center @lg/card:justify-between @lg/card:gap-4";
const CHART_AREA = "relative min-h-[12rem] flex-1";
const TICK_INK =
  "[&_.recharts-cartesian-axis-tick_text]:fill-on-surface-variant [&_.recharts-cartesian-axis-tick_text]:tabular-nums [&_.recharts-cartesian-axis-tick_text]:text-[0.6875rem] [&_.recharts-cartesian-axis-tick_text]:font-medium";

const STATE_BADGE: Record<ThermalState, BadgeVariant> = {
  normal: "success",
  warm: "warning",
  throttling: "destructive",
};
const STATE_GLYPH: Record<ThermalState, typeof ThermometerIcon> = {
  normal: SnowflakeIcon,
  warm: ThermometerSunIcon,
  throttling: FlameIcon,
};
const glyph = (c: string) => <CheckIcon size={SEGMENTED.GLYPH} className={c} aria-hidden="true" />;
const EVENTS_SHOWN = 10;
const PLOT_MARGIN = { top: 8, right: 16, bottom: 0, left: 0 } as const;

/** Draft shape for the editable config — strings so a mid-edit field can be empty. */
interface Draft {
  enabled: boolean;
  warn: string;
  throttle: string;
}

function useDraft(saved: ThermalConfig) {
  const sig = `${saved.enabled}/${saved.warn_c}/${saved.throttle_c}`;
  const [draft, setDraft] = useMemoDraft(sig, () => ({
    enabled: saved.enabled,
    warn: String(saved.warn_c),
    throttle: String(saved.throttle_c),
  }));
  const dirty = draft.enabled !== saved.enabled || Number(draft.warn) !== saved.warn_c || Number(draft.throttle) !== saved.throttle_c;
  return [draft, setDraft, dirty] as const;
}

// Re-seed the draft when the saved signature changes, render-phase (no effect).
function useMemoDraft(sig: string, make: () => Draft) {
  const [draft, setDraft] = useState<Draft>(make);
  const [prev, setPrev] = useState(sig);
  if (sig !== prev) {
    setPrev(sig);
    setDraft(make());
  }
  return [draft, setDraft] as const;
}

interface ReadoutProps extends TooltipProps<ValueType, NameType> {
  unit: string;
}

function Readout({ active, payload, unit }: ReadoutProps) {
  const { t, i18n } = useTranslation("common");
  const point = payload?.[0]?.payload as { t: number; temp: number; carriers: number } | undefined;
  if (!active || !point) return null;
  const time = new Date(point.t * 1000).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" });
  return (
    <div className="bg-surface-container-high grid min-w-[9rem] gap-1 rounded-field px-3 py-2 text-xs leading-5 tabular-nums shadow-lg">
      <span className="font-semibold">{time}</span>
      <span className="flex items-center justify-between gap-4">
        <span className="text-on-surface-variant">{t(`${K}.chart.temp`)}</span>
        {Math.round(point.temp)} {unit}
      </span>
      <span className="flex items-center justify-between gap-4">
        <span className="text-on-surface-variant">{t(`${K}.chart.carriers`)}</span>
        {point.carriers}
      </span>
    </div>
  );
}

export function ThermalCard() {
  const { t, i18n } = useTranslation("common");
  const api = useThermal();
  const { saved: savedFlash, markSaved } = useSaveFlash();
  const d = api.data;

  const config: ThermalConfig = d?.config ?? { enabled: false, warn_c: 70, throttle_c: 80 };
  const [draft, setDraft, dirty] = useDraft(config);

  const warnN = Number(draft.warn);
  const throttleN = Number(draft.throttle);
  const warnOk = /^\d{2,3}$/.test(draft.warn) && warnN >= 40 && warnN <= 110;
  const throttleOk = /^\d{2,3}$/.test(draft.throttle) && throttleN >= 40 && throttleN <= 110;
  const orderOk = !warnOk || !throttleOk || warnN < throttleN;
  const valid = warnOk && throttleOk && orderOk;

  const chartConfig = useMemo(() => ({ temp: { label: t(`${K}.chart.temp`), color: "var(--primary)" } }) satisfies ChartConfig, [t]);
  const unit = "°C";

  const rangeOptions = THERMAL_RANGES.map((r) => ({ value: r, label: t(`${K}.range.${r}`), numeric: true }));

  const header = (
    <CardHeader className={PAD}>
      <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
    </CardHeader>
  );

  if (api.isLoading && !d) {
    return (
      <Card className={CARD} aria-busy="true">
        {header}
        <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
          <div className={ROW}>
            <Skeleton className="h-5 w-28 rounded-inline" />
            <Skeleton className="h-[2.625rem] w-32 rounded-pill" />
          </div>
          <Skeleton className="mt-2 h-48 rounded-tile" />
        </CardContent>
        <CardFoot className={PAD} liveStatus={false} aria-hidden="true" actions={<Skeleton className="h-10 w-32 rounded-pill" />} />
      </Card>
    );
  }

  if (!d) {
    return (
      <Card className={CARD}>
        {header}
        <CardContent className={cn(PAD, "flex flex-col items-start gap-3")}>
          <Badge variant="destructive">
            <AlertCircleIcon className="size-3" aria-hidden />
            {t(`${K}.load_failed`)}
          </Badge>
          <Button type="button" variant="tonal-neutral" size="action" onClick={() => void api.refresh()}>
            {t(`${K}.retry`)}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const cur = d.current;
  const CurGlyph = cur ? STATE_GLYPH[cur.state] : ThermometerIcon;
  const throttling = cur?.state === "throttling";
  const lossPct = throttling && cur.baseline_carriers > 0 ? Math.round((1 - cur.carriers / cur.baseline_carriers) * 100) : null;

  const series = d.series.map((p) => ({ t: p.t, temp: p.temp, carriers: p.carriers }));
  const temps = series.map((p) => p.temp);
  const yMin = Math.min(config.warn_c - 10, ...(temps.length ? temps : [config.warn_c]));
  const yMax = Math.max(config.throttle_c + 5, ...(temps.length ? temps : [config.throttle_c]));
  const timeFmt = (ms: number) =>
    api.range === "24h"
      ? new Date(ms).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" })
      : new Date(ms).toLocaleDateString(i18n.language, { month: "short", day: "numeric" });

  const onSave = async () => {
    const res = await api.save({ enabled: draft.enabled, warn_c: warnN, throttle_c: throttleN });
    if (res.ok) {
      markSaved();
      toast.success(t(draft.enabled ? `${K}.toast_saved_on` : `${K}.toast_saved_off`));
    } else {
      toast.error(t(`${K}.toast_save_failed`), { description: res.detail || undefined });
    }
  };

  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
        <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
        <div className="flex justify-start pb-1">
          <SegmentedField
            value={api.range}
            onValueChange={(v) => api.setRange(v as ThermalRange)}
            options={rangeOptions}
            ariaLabel={t(`${K}.range_aria`)}
            breakpoint="never"
            glyph={() => null}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 px-1 pb-1" aria-live="polite">
          {cur ? (
            <Badge variant={STATE_BADGE[cur.state]}>
              <CurGlyph className="size-3" aria-hidden />
              {t(`${K}.state.${cur.state}`)}
            </Badge>
          ) : (
            <Badge variant="muted">
              <ThermometerIcon className="size-3" aria-hidden />
              {t(`${K}.no_reading`)}
            </Badge>
          )}
          {cur ? <span className="text-sm font-semibold tabular-nums">{Math.round(cur.temp)} {unit}</span> : null}
        </div>

        {throttling && lossPct !== null ? (
          <p className="text-destructive-on-surface px-1 pb-1 text-sm text-pretty">
            {t(`${K}.impact`, { pct: lossPct, carriers: cur.carriers, baseline: cur.baseline_carriers })}
          </p>
        ) : null}

        <div className="grid grid-cols-3 gap-2 pb-1">
          <div className={STAT}>
            <span className={STAT_LABEL}>{t(`${K}.today.peak`)}</span>
            <span className={STAT_VALUE}>{d.today.peak_c !== null ? `${Math.round(d.today.peak_c)} ${unit}` : "—"}</span>
          </div>
          <div className={STAT}>
            <span className={STAT_LABEL}>{t(`${K}.today.warm`)}</span>
            <span className={STAT_VALUE}>{t(`${K}.minutes`, { count: d.today.minutes_warm })}</span>
          </div>
          <div className={STAT}>
            <span className={STAT_LABEL}>{t(`${K}.today.throttling`)}</span>
            <span className={STAT_VALUE}>{t(`${K}.minutes`, { count: d.today.minutes_throttling })}</span>
          </div>
        </div>

        <div className={CHART_AREA} role="img" aria-label={t(`${K}.chart.aria`, { range: t(`${K}.range.${api.range}`) })}>
          {series.length === 0 ? (
            <div className="flex h-full min-h-[12rem] items-center justify-center rounded-tile bg-surface-container">
              <span className="text-on-surface-variant text-sm">{t(`${K}.chart.empty`)}</span>
            </div>
          ) : (
            <ChartContainer config={chartConfig} className={cn("absolute inset-0 aspect-auto", TICK_INK)}>
              <LineChart data={series.map((p) => ({ ...p, ms: p.t * 1000 }))} margin={PLOT_MARGIN}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="ms"
                  type="number"
                  scale="time"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={timeFmt}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  height={26}
                  minTickGap={40}
                />
                <YAxis
                  domain={[Math.floor(yMin), Math.ceil(yMax)]}
                  width={38}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  tickFormatter={(v: number) => `${v}°`}
                />
                <ReferenceLine y={config.warn_c} stroke="var(--warning)" strokeWidth={1.5} strokeDasharray="4 4" />
                <ReferenceLine y={config.throttle_c} stroke="var(--destructive)" strokeWidth={1.5} strokeDasharray="4 4" />
                <ChartTooltip cursor={{ stroke: "var(--on-surface-variant)", strokeOpacity: 0.6 }} content={<Readout unit={unit} />} />
                <Line dataKey="temp" type="monotone" stroke="var(--color-temp)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
              </LineChart>
            </ChartContainer>
          )}
        </div>
        <div className="text-on-surface-variant flex flex-wrap items-center gap-4 px-1 text-xs font-medium">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-[3px] w-3.5 flex-none rounded-pill bg-primary" />
            {t(`${K}.chart.temp`)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-0 w-3.5 flex-none border-t-2 border-dashed border-warning" />
            {t(`${K}.chart.warn_line`)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-0 w-3.5 flex-none border-t-2 border-dashed border-destructive" />
            {t(`${K}.chart.throttle_line`)}
          </span>
        </div>

        {d.events.length > 0 ? (
          <div className="flex flex-col gap-[0.3125rem] pt-2">
            <span className="text-on-surface-variant px-1 pb-1 text-xs font-semibold">{t(`${K}.events.title`)}</span>
            {d.events.slice(0, EVENTS_SHOWN).map((e) => (
              <div key={`${e.t}-${e.state}`} className={EVENT_ROW}>
                <span className="flex items-center gap-2 text-[0.8125rem]">
                  <Badge variant={STATE_BADGE[e.state]}>
                    {e.state === "throttling" ? <FlameIcon className="size-3" aria-hidden /> : <SnowflakeIcon className="size-3" aria-hidden />}
                    {t(`${K}.state.${e.state}`)}
                  </Badge>
                  <span className="text-on-surface-variant tabular-nums">
                    {new Date(e.t * 1000).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" })}
                  </span>
                </span>
                <span className="text-on-surface-variant text-xs tabular-nums @lg/card:text-right">
                  {t(`${K}.events.detail`, { temp: Math.round(e.temp), carriers: e.carriers })}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex flex-col gap-[0.3125rem] pt-2">
          <div className={ROW}>
            <span className={ROW_LABEL}>
              {t(`${K}.enabled`)}
              <HintIcon label={t(`${K}.watch_only_label`)}>{t(`${K}.watch_only_hint`)}</HintIcon>
            </span>
            <SegmentedField
              value={draft.enabled ? "on" : "off"}
              onValueChange={(v) => setDraft({ ...draft, enabled: v === "on" })}
              options={[
                { value: "off", label: t("state.off") },
                { value: "on", label: t("state.on") },
              ]}
              ariaLabel={t(`${K}.enabled`)}
              breakpoint="never"
              disabled={api.isSaving}
              glyph={glyph}
            />
          </div>
          <div className={ROW}>
            <span className={ROW_LABEL}>{t(`${K}.warn_at`)}</span>
            <span className="flex items-center gap-2">
              <Input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="70"
                value={draft.warn}
                disabled={api.isSaving}
                aria-invalid={draft.warn !== "" && (!warnOk || !orderOk)}
                aria-label={t(`${K}.warn_at`)}
                className={INPUT}
                onChange={(e) => setDraft({ ...draft, warn: e.target.value.trim() })}
              />
              <span className="text-on-surface-variant text-sm">{unit}</span>
            </span>
          </div>
          <div className={ROW}>
            <span className={ROW_LABEL}>{t(`${K}.throttle_at`)}</span>
            <span className="flex items-center gap-2">
              <Input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="80"
                value={draft.throttle}
                disabled={api.isSaving}
                aria-invalid={draft.throttle !== "" && (!throttleOk || !orderOk)}
                aria-label={t(`${K}.throttle_at`)}
                className={INPUT}
                onChange={(e) => setDraft({ ...draft, throttle: e.target.value.trim() })}
              />
              <span className="text-on-surface-variant text-sm">{unit}</span>
            </span>
          </div>
          {!orderOk ? <span className="text-destructive-on-surface px-1 text-xs">{t(`${K}.order_error`)}</span> : null}
          <p className="text-on-surface-variant px-1 pt-1 text-sm text-pretty">{t(`${K}.note`)}</p>
        </div>
      </CardContent>
      <CardFoot
        className={PAD}
        status={dirty ? <span className="text-on-surface font-medium">{t(`${K}.unsaved`)}</span> : undefined}
        actions={
          <>
            {dirty ? (
              <Button
                type="button"
                variant="ghost"
                size="action"
                disabled={api.isSaving}
                onClick={() => setDraft({ enabled: config.enabled, warn: String(config.warn_c), throttle: String(config.throttle_c) })}
              >
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={api.isSaving}
              saved={savedFlash}
              disabled={!dirty || !valid || api.isSaving}
              onClick={() => void onSave()}
            />
          </>
        }
      />
    </Card>
  );
}
