"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PauseCircleIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { MetricBar } from "@/components/ui/metric-bar";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { Skeleton } from "@/components/ui/skeleton";
import { useChaff, type ChaffConfig, type ChaffHours, type ChaffIntensity } from "@/hooks/use-privacy";
import { cn } from "@/lib/utils";

import { CARD_PAD, CARD_SHELL } from "../shapes";
import { CardError, CardHead, CardSkeleton, Choice, K, OnOff, Row, fmtWhen } from "./parts";
import { BODY, COL, FIELD_ERROR, NOTE, NUMBER_FIELD, ROW_NONE, ROW_VALUE, SECTION, SECTION_LABEL, SKELETON, SPLIT, USAGE } from "./shapes";

const C = `${K}.chaff`;
const MB = 1_000_000;
const BUDGET_MIN = 10;
const BUDGET_MAX = 1_000_000;

type Draft = Omit<ChaffConfig, "monthly_mb"> & { monthly_mb: string };

export function ChaffCard() {
  const { t, i18n } = useTranslation("system-settings");
  const api = useChaff();
  const s = api.state;
  const { saved, markSaved } = useSaveFlash();
  const [edits, setEdits] = useState<Partial<Draft>>({});

  if (!s) {
    if (api.isLoading) {
      return (
        <CardSkeleton card="chaff" rows={4}>
          <div className={SECTION}>
            <Skeleton className={cn(SKELETON.LABEL, "mx-1")} />
            <Skeleton className={SKELETON.USAGE} />
          </div>
        </CardSkeleton>
      );
    }
    return <CardError card="chaff" onRetry={() => void api.refresh()} />;
  }

  const base: Draft = { ...s.config, monthly_mb: String(s.config.monthly_mb) };
  const d: Draft = { ...base, ...edits };
  const budget = Number(d.monthly_mb);
  const budgetValid = /^\d+$/.test(d.monthly_mb.trim()) && budget >= BUDGET_MIN && budget <= BUDGET_MAX;
  const dirtyCount = (Object.keys(d) as (keyof Draft)[]).filter((k) => String(d[k]).trim() !== String(base[k])).length;
  const busy = api.busy !== null;
  const set = <F extends keyof Draft>(f: F, v: Draft[F]) => setEdits((e) => ({ ...e, [f]: v }));
  const nf = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });

  const usedMb = s.usage.bytes / MB;
  const budgetMb = s.config.monthly_mb;
  const pct = budgetMb > 0 ? Math.min(100, (usedMb / budgetMb) * 100) : 0;
  const reached = usedMb >= budgetMb;

  const onSave = async () => {
    if (!budgetValid) return;
    const r = await api.save({ ...d, monthly_mb: budget });
    if (!r.ok) {
      toast.error(t(`${C}.toast.save_failed`), { description: r.detail || undefined });
      return;
    }
    markSaved();
    setEdits({});
    toast.success(t(d.enabled ? `${C}.toast.saved_on` : `${C}.toast.saved_off`));
  };

  return (
    <Card className={CARD_SHELL}>
      <CardHead card="chaff" />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={SPLIT}>
          <div className={COL}>
            <Row label={t(`${C}.enable`)}>
              <OnOff label={t(`${C}.enable`)} value={d.enabled} onChange={(v) => set("enabled", v)} disabled={busy} />
            </Row>
            <Row label={<label htmlFor="chaff-budget">{t(`${C}.budget`)}</label>}>
              <InputGroup host="container" className={NUMBER_FIELD}>
                <InputGroupInput
                  id="chaff-budget"
                  inputMode="numeric"
                  value={d.monthly_mb}
                  onChange={(e) => set("monthly_mb", e.target.value)}
                  aria-invalid={!budgetValid || undefined}
                  aria-describedby={!budgetValid ? "chaff-budget-error" : undefined}
                  disabled={busy}
                  className="tabular-nums"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText>{t(`${C}.mb`)}</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
            </Row>
            {!budgetValid ? (
              <p id="chaff-budget-error" className={cn(FIELD_ERROR, "text-right")}>
                {t(`${C}.budget_invalid`, { min: BUDGET_MIN, max: nf.format(BUDGET_MAX) })}
              </p>
            ) : null}
            <Row label={t(`${C}.intensity`)}>
              <Choice<ChaffIntensity>
                label={t(`${C}.intensity`)}
                value={d.intensity}
                options={[
                  { value: "low", label: t(`${C}.low`) },
                  { value: "medium", label: t(`${C}.medium`) },
                  { value: "high", label: t(`${C}.high`) },
                ]}
                onChange={(v) => set("intensity", v)}
                disabled={busy}
                breakpoint="sm"
              />
            </Row>
            <Row label={t(`${C}.hours`)}>
              <Choice<ChaffHours>
                label={t(`${C}.hours`)}
                value={d.hours}
                options={[
                  { value: "all", label: t(`${C}.hours_all`) },
                  { value: "night", label: t(`${C}.hours_night`) },
                  { value: "day", label: t(`${C}.hours_day`) },
                ]}
                onChange={(v) => set("hours", v)}
                disabled={busy}
                breakpoint="sm"
              />
            </Row>
            <p className={cn(NOTE, "pt-2")}>{t(`${C}.consequence`)}</p>
          </div>

          <div className={SECTION}>
            <span className={SECTION_LABEL}>{t(`${C}.this_month`)}</span>
            <div className={USAGE.ROOT}>
              <div className={USAGE.LINE}>
                <span className={USAGE.FIGURE}>
                  {t(`${C}.used_of`, { used: nf.format(usedMb), budget: nf.format(budgetMb) })}
                </span>
                <span className={USAGE.CAPTION}>{t(`${C}.requests`, { count: s.usage.requests })}</span>
              </div>
              <MetricBar value={pct} max={100} warnAt={101} dangerAt={102} colorOverride="primary" />
            </div>
            {reached && s.config.enabled ? (
              <div className="px-1 pt-1">
                <Badge variant="info">
                  <PauseCircleIcon className="size-3" aria-hidden />
                  {t(`${C}.reached`)}
                </Badge>
              </div>
            ) : null}
            <Row label={t(`${C}.last_fire`)}>
              {s.last_fire ? (
                <span className={ROW_VALUE}>
                  {fmtWhen(s.last_fire.t, i18n.language)}
                  <span className="text-on-surface-variant ml-2 font-medium">
                    {t(`${C}.kb`, { n: nf.format(s.last_fire.bytes / 1000) })}
                  </span>
                </span>
              ) : (
                <span className={ROW_NONE}>{t(`${C}.never`)}</span>
              )}
            </Row>
          </div>
        </div>
      </CardContent>
      <CardFoot
        className={CARD_PAD}
        liveStatus={false}
        status={dirtyCount > 0 ? <span>{t(`${K}.unsaved`, { count: dirtyCount })}</span> : undefined}
        actions={
          <>
            {dirtyCount > 0 ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={() => setEdits({})}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={api.busy === "save"}
              saved={saved}
              blockedReason={dirtyCount === 0 ? t(`${K}.blocked_clean`) : !budgetValid ? t(`${K}.blocked_invalid`) : null}
              disabled={busy}
              onClick={() => void onSave()}
            />
          </>
        }
      />
    </Card>
  );
}
