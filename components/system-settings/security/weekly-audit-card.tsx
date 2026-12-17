"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  CheckCircle2Icon,
  CheckIcon,
  CircleMinusIcon,
  Loader2Icon,
  PlayIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { AUDIT_TESTS, type AuditSchedule, type AuditTest, type useOperatorAudit } from "@/hooks/use-operator-audit";
import { cn } from "@/lib/utils";

import { hourLabel } from "./integrity-card";
import {
  BODY,
  CARD,
  CONTROL_H,
  HISTORY_CHIPS,
  HISTORY_DATE,
  HISTORY_ROW,
  HISTORY_SKELETON_ROWS,
  PAD,
  ROW,
  ROW_LABEL,
  SECTION,
  SECTION_HEAD,
  SECTION_LABEL,
  SELECT,
  SELECT_DAY,
} from "./shapes";

const K = "securityCheck.weekly";
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const glyph = (c: string) => <CheckIcon size={SEGMENTED.GLYPH} className={c} aria-hidden="true" />;

type Tone = "ok" | "skip" | "bad" | "warn";
// The worker's compact verdicts per test; anything unlisted is a warning.
const OK = new Set(["ok", "clean"]);
const SKIP = new Set(["error", "no_openssl", "unknown"]);
const BAD = new Set(["untrusted", "intercepted", "identity", "exposed"]);
const toneOf = (v: string): Tone => (OK.has(v) ? "ok" : SKIP.has(v) ? "skip" : BAD.has(v) ? "bad" : "warn");
const TONE_BADGE: Record<Exclude<Tone, "ok">, BadgeVariant> = { bad: "destructive", warn: "warning", skip: "muted" };
const TONE_GLYPH: Record<Exclude<Tone, "ok">, typeof CheckCircle2Icon> = {
  bad: ShieldAlertIcon,
  warn: TriangleAlertIcon,
  skip: CircleMinusIcon,
};
const TONE_RANK: Record<Tone, number> = { bad: 0, warn: 1, skip: 2, ok: 3 };

export function WeeklyAuditCard({ a }: { a: ReturnType<typeof useOperatorAudit> }) {
  const { t, i18n } = useTranslation("common");
  const { saved, markSaved } = useSaveFlash();
  const [edits, setEdits] = useState<Partial<AuditSchedule>>({});

  const dayName = useMemo(() => {
    const f = new Intl.DateTimeFormat(i18n.language, { weekday: "long", timeZone: "UTC" });
    // 2023-01-01 was a Sunday, so day 0 lands on it.
    return (d: number) => f.format(new Date(Date.UTC(2023, 0, 1 + d)));
  }, [i18n.language]);

  const s = a.schedule;
  const draft: AuditSchedule = { enabled: false, day: 0, hour: 4, ...s, ...edits };
  const dirtyCount = s
    ? Number(draft.enabled !== s.enabled) + Number(draft.day !== s.day) + Number(draft.hour !== s.hour)
    : 0;
  const busy = a.busy !== null;

  const header = (
    <CardHeader className={PAD}>
      <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
    </CardHeader>
  );

  if (!s) {
    // The operator card above already carries the load error and its retry; this mirrors it quietly.
    return (
      <Card className={CARD} aria-busy={!a.failed}>
        {header}
        <CardContent className={cn(PAD, BODY)}>
          {a.failed ? (
            <div className="flex flex-col items-start gap-3">
              <span className="text-on-surface-variant text-sm">{t(`${K}.load_failed`)}</span>
              <Button type="button" variant="tonal-neutral" size="action" onClick={() => void a.refresh()}>
                {t("securityCheck.integrity.retry")}
              </Button>
            </div>
          ) : (
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className={ROW}>
                <Skeleton className="h-5 w-28 rounded-inline" />
                <Skeleton className={cn(CONTROL_H, "w-32 rounded-pill")} />
              </div>
            ))
          )}
        </CardContent>
      </Card>
    );
  }

  const onSave = async () => {
    const r = await a.saveSchedule(draft);
    if (!r.ok) {
      toast.error(t(`${K}.toast_save_failed`));
      return;
    }
    markSaved();
    setEdits({});
    toast.success(
      draft.enabled
        ? t(`${K}.toast_saved_on`, { day: dayName(draft.day), time: hourLabel(draft.hour) })
        : t(`${K}.toast_saved_off`),
    );
  };
  const onRun = async () => {
    const r = await a.runAll();
    if (r.ok) toast.success(t(`${K}.toast_started`));
    else toast.error(t(`${K}.toast_run_failed`));
  };

  const history = a.history ?? [];
  const when = (ts: number) =>
    new Date(ts * 1000).toLocaleString(i18n.language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <Card className={CARD}>
      {header}
      <CardContent className={cn(PAD, BODY)}>
        <div className={ROW}>
          <span className={ROW_LABEL}>{t(`${K}.enabled`)}</span>
          <SegmentedField
            value={draft.enabled ? "on" : "off"}
            onValueChange={(v) => setEdits((e) => ({ ...e, enabled: v === "on" }))}
            options={[
              { value: "off", label: t("state.off") },
              { value: "on", label: t("state.on") },
            ]}
            ariaLabel={t(`${K}.enabled`)}
            disabled={busy}
            breakpoint="never"
            glyph={glyph}
          />
        </div>
        <div className={ROW}>
          <span id="weekly-day" className={ROW_LABEL}>
            {t(`${K}.day`)}
          </span>
          <Select value={String(draft.day)} onValueChange={(v) => setEdits((e) => ({ ...e, day: Number(v) }))} disabled={busy || !draft.enabled}>
            <SelectTrigger aria-labelledby="weekly-day" host="container" className={SELECT_DAY}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DAYS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {dayName(d)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className={ROW}>
          <span id="weekly-hour" className={ROW_LABEL}>
            {t(`${K}.hour`)}
          </span>
          <Select value={String(draft.hour)} onValueChange={(v) => setEdits((e) => ({ ...e, hour: Number(v) }))} disabled={busy || !draft.enabled}>
            <SelectTrigger aria-labelledby="weekly-hour" host="container" className={cn(SELECT, "tabular-nums")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HOURS.map((h) => (
                <SelectItem key={h} value={String(h)} className="tabular-nums">
                  {hourLabel(h)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className={SECTION}>
          <div className={SECTION_HEAD}>
            <span className={SECTION_LABEL}>{t(`${K}.history`)}</span>
          </div>
          {a.history === null ? (
            Array.from({ length: HISTORY_SKELETON_ROWS }).map((_, i) => (
              <div key={i} className={HISTORY_ROW}>
                <Skeleton className="h-5 w-32 rounded-inline" />
                <Skeleton className="h-[1.375rem] w-24 rounded-pill" />
              </div>
            ))
          ) : history.length === 0 ? (
            <p className="text-on-surface-variant px-1 text-sm">{t(`${K}.history_empty`)}</p>
          ) : (
            history.map((e) => {
              const found = AUDIT_TESTS.flatMap((k): { k: AuditTest; tone: Tone }[] =>
                e.results[k] !== undefined ? [{ k, tone: toneOf(e.results[k]!) }] : [],
              )
                .filter((x) => x.tone !== "ok")
                .sort((x, y) => TONE_RANK[x.tone] - TONE_RANK[y.tone]);
              return (
                <div key={e.t} className={HISTORY_ROW}>
                  <span className={HISTORY_DATE}>{when(e.t)}</span>
                  <span className={HISTORY_CHIPS}>
                    {found.length === 0 ? (
                      <Badge variant="success">
                        <CheckCircle2Icon className="size-3" aria-hidden />
                        {t(`${K}.all_clear`)}
                      </Badge>
                    ) : (
                      found.map(({ k, tone }) => {
                        const G = TONE_GLYPH[tone as Exclude<Tone, "ok">];
                        return (
                          <Badge key={k} variant={TONE_BADGE[tone as Exclude<Tone, "ok">]}>
                            <G className="size-3" aria-hidden />
                            {t(`${K}.test.${k}`)}
                          </Badge>
                        );
                      })
                    )}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </CardContent>
      <CardFoot
        className={PAD}
        status={
          a.auditRunning ? (
            <span className="flex items-center gap-1.5">
              <Loader2Icon className="size-3.5 motion-safe:animate-spin" aria-hidden />
              {a.auditStep ? t(`${K}.running_step`, a.auditStep) : t(`${K}.running`)}
            </span>
          ) : dirtyCount > 0 ? (
            <span>{t(`${K}.unsaved`, { count: dirtyCount })}</span>
          ) : undefined
        }
        actions={
          <>
            {dirtyCount > 0 ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={() => setEdits({})}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="action" disabled={busy || a.auditRunning} onClick={() => void onRun()}>
              {a.busy === "run_all" ? (
                <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
              ) : (
                <PlayIcon className="size-4" aria-hidden />
              )}
              {t(`${K}.run_now`)}
            </Button>
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={a.busy === "schedule"}
              saved={saved}
              disabled={dirtyCount === 0 || busy}
              onClick={() => void onSave()}
            />
          </>
        }
      />
    </Card>
  );
}
