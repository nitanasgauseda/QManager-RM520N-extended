"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertCircleIcon, CheckIcon, CloudRainIcon, MapPinIcon, SunIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SEGMENTED, SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useInsights, type LongHistory, type WeatherImpact } from "@/hooks/use-insights";
import { cn } from "@/lib/utils";

import { WEATHER } from "./weather-shapes";

// Weather vs signal: the on/off pill saves at once through the insights settings; the body compares rain and dry hours.

const K = "signalWeather";
const glyph = (className: string) => <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />;

const fmt1 = (v: number | null) => (v === null ? "—" : v.toFixed(1));

function Impact({ impact }: { impact: WeatherImpact }) {
  const { t } = useTranslation("common");
  const rows: { key: string; wet: string; dry: string }[] = [
    { key: "sinr", wet: t(`${K}.db`, { v: fmt1(impact.sinr_wet) }), dry: t(`${K}.db`, { v: fmt1(impact.sinr_dry) }) },
    {
      key: "download",
      wet: t(`${K}.mbps`, { v: fmt1(impact.dl_wet_mbps) }),
      dry: t(`${K}.mbps`, { v: fmt1(impact.dl_dry_mbps) }),
    },
    { key: "hours", wet: t(`${K}.hours_v`, { v: impact.wet_hours }), dry: t(`${K}.hours_v`, { v: impact.dry_hours }) },
  ];
  const summary =
    impact.sinr_wet !== null && impact.sinr_dry !== null && impact.dl_wet_mbps !== null && impact.dl_dry_mbps !== null
      ? t(`${K}.summary`, {
          sinr_wet: fmt1(impact.sinr_wet),
          sinr_dry: fmt1(impact.sinr_dry),
          dl_wet: fmt1(impact.dl_wet_mbps),
          dl_dry: fmt1(impact.dl_dry_mbps),
        })
      : null;
  return (
    <div className="flex flex-col gap-3">
      {summary ? <p className={WEATHER.SUMMARY}>{summary}</p> : null}
      <div className={WEATHER.STACK}>
        <div className={WEATHER.HEAD_ROW}>
          <span />
          <span className={WEATHER.HEAD_CELL}>
            <CloudRainIcon className="size-3.5" aria-hidden />
            {t(`${K}.rain`)}
          </span>
          <span className={WEATHER.HEAD_CELL}>
            <SunIcon className="size-3.5" aria-hidden />
            {t(`${K}.dry`)}
          </span>
        </div>
        {rows.map((r) => (
          <div key={r.key} className={WEATHER.ROW}>
            <span className={WEATHER.KEY}>{t(`${K}.row.${r.key}`)}</span>
            <span className={WEATHER.VALUE}>{r.wet}</span>
            <span className={WEATHER.VALUE_DRY}>{r.dry}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WeatherCard({ history, onSaved }: { history: LongHistory | null; onSaved: () => void }) {
  const { t } = useTranslation("common");
  const ins = useInsights();
  const [pending, setPending] = useState<boolean | null>(null);

  const savedOn = ins.state?.config.weather === true;
  const value = pending ?? savedOn;

  const handleToggle = async (on: boolean) => {
    if (!ins.state || on === savedOn) return;
    setPending(on);
    const res = await ins.save({ ...ins.state.config, weather: on });
    setPending(null);
    if (res.ok) {
      toast.success(t(on ? `${K}.toast.on` : `${K}.toast.off`));
      onSaved();
    } else {
      toast.error(t(`${K}.toast.failed`), { description: res.error && res.error !== "failed" ? res.error : undefined });
    }
  };

  const w = history?.weather;
  let body: React.ReactNode;
  if (!value) {
    body = <p className={WEATHER.NOTE}>{t(`${K}.off_note`)}</p>;
  } else if (!history) {
    body = (
      <div className={WEATHER.STACK} aria-hidden="true">
        <Skeleton className={WEATHER.SKELETON_LINE} />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className={WEATHER.SKELETON_ROW} />
        ))}
      </div>
    );
  } else if (w?.status === "no_location") {
    body = (
      <div className="flex flex-col items-start gap-2">
        <Badge variant="info">
          <MapPinIcon className="size-3" aria-hidden />
          {t(`${K}.no_location_title`)}
        </Badge>
        <p className={WEATHER.NOTE}>
          {t(`${K}.no_location`)}{" "}
          <Link href="/cellular/tower-map" className="text-primary-on-surface font-medium underline-offset-4 hover:underline">
            {t(`${K}.no_location_link`)}
          </Link>
        </p>
      </div>
    );
  } else if (w?.impact) {
    body = <Impact impact={w.impact} />;
  } else {
    body = (
      <div className="flex flex-col items-start gap-2">
        <Badge variant="info">
          <CloudRainIcon className="size-3" aria-hidden />
          {t(`${K}.empty_title`)}
        </Badge>
        <p className={WEATHER.NOTE}>{t(`${K}.empty`)}</p>
      </div>
    );
  }

  return (
    <Card className={WEATHER.CARD}>
      <CardHeader className={WEATHER.PAD}>
        <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
        <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(WEATHER.PAD, WEATHER.BODY)}>
        {ins.state ? (
          <div className={WEATHER.TOGGLE_ROW}>
            <span className={WEATHER.TOGGLE_LABEL}>{t(`${K}.toggle_label`)}</span>
            <SegmentedField
              value={value ? "on" : "off"}
              onValueChange={(v) => void handleToggle(v === "on")}
              options={[
                { value: "off", label: t(`${K}.off`) },
                { value: "on", label: t(`${K}.on`) },
              ]}
              ariaLabel={t(`${K}.toggle_label`)}
              breakpoint="never"
              disabled={pending !== null}
              glyph={glyph}
            />
          </div>
        ) : ins.isLoading ? (
          <div className={WEATHER.TOGGLE_ROW} aria-hidden="true">
            <Skeleton className={WEATHER.SKELETON_LABEL} />
            <Skeleton className={WEATHER.SKELETON_PILL} />
          </div>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <Badge variant="destructive">
              <AlertCircleIcon className="size-3" aria-hidden />
              {t(`${K}.load_failed`)}
            </Badge>
            <Button type="button" variant="tonal-neutral" size="action" onClick={() => void ins.refresh()}>
              {t(`${K}.retry`)}
            </Button>
          </div>
        )}
        {ins.state ? <div className="flex min-w-0 flex-col gap-3">{body}</div> : null}
      </CardContent>
    </Card>
  );
}

export default WeatherCard;
