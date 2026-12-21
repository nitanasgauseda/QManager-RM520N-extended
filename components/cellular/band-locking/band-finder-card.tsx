"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CARD_FOOT, CARD_FOOT_ACTIONS, CardFoot } from "@/components/ui/card-foot";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SEGMENTED, SegmentedField } from "@/components/ui/segmented-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBandFinder,
  type FinderKind,
  type BandFinderCandidate,
  type BandFinderConfig,
  type BandFinderState,
} from "@/hooks/use-band-finder";
import { cn } from "@/lib/utils";

import {
  BADGE_GLYPH_SIZE,
  BAND_CARD,
  CARD_PAD,
  FINDER_BODY,
  FINDER_COLUMN,
  FINDER_GLYPH,
  FINDER_GROUP,
  FINDER_PROGRESS,
  FINDER_RESULT,
  FINDER_ROW,
  FINDER_RUN_BADGE,
  FINDER_SECTION,
  FINDER_SELECT,
  FINDER_SKELETON,
  FINDER_STATE_BADGE,
} from "./shapes";

// Band finder and tower finder: schedule speed tests across band combinations or cells and report (or apply) the fastest.
// Settings commit from the CardFoot; Run now / Stop are operational and need no saved draft beyond the config.

const KEY: Record<FinderKind, string> = { band: "band_finder", tower: "tower_finder" };

/** Backend labels follow three fixed patterns; render them in the UI language. */
function candidateLabel(K: string, label: string, t: (k: string, o?: Record<string, string>) => string): string {
  if (label === "Current setup" || label === "Network choice") return t(`${K}.cand_current`);
  const lte = /^Without B(\d+)$/.exec(label);
  if (lte) return t(`${K}.cand_without`, { band: lte[1] });
  const nr = /^5G n(\d+) only$/.exec(label);
  if (nr) return t(`${K}.cand_nr_only`, { band: nr[1] });
  return label;
}

/** Day values in display order: every day first, then Monday through Sunday. */
const DAY_ORDER = [7, 1, 2, 3, 4, 5, 6, 0] as const;

const renderCheckGlyph = (className: string) => (
  <MaterialSymbol name="check" filled size={SEGMENTED.GLYPH} aria-hidden="true" className={className} />
);

/** Weekday name for 0=Sunday…6, from the locale itself (2023-01-01 was a Sunday). */
const weekdayName = (day: number, locale: string) =>
  new Date(2023, 0, 1 + day).toLocaleDateString(locale, { weekday: "long" });

const hourName = (hour: number, locale: string) =>
  new Date(2023, 0, 1, hour, 0).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

const fmtWhen = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleString(locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const fmtMbps = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));

function CardHead({ K, chip }: { K: string; chip?: React.ReactNode }) {
  const { t } = useTranslation("cellular");
  return (
    <CardHeader className={CARD_PAD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <CardTitle className="text-lg">{t(`${K}.title`)}</CardTitle>
          <CardDescription className="text-pretty">{t(`${K}.description`)}</CardDescription>
        </div>
        {chip}
      </div>
    </CardHeader>
  );
}

function ResultRow({ K, c, winner, applied }: { K: string; c: BandFinderCandidate; winner: boolean; applied: boolean }) {
  const { t } = useTranslation("cellular");
  const ok = c.status === "ok" && c.dl_mbps !== null;
  return (
    <div className={FINDER_RESULT.ROW}>
      <div className={FINDER_RESULT.TEXT}>
        <div className={FINDER_RESULT.NAME_LINE}>
          <span className={FINDER_RESULT.NAME}>{candidateLabel(K, c.label, t)}</span>
          {winner ? (
            <Badge variant="success">
              <MaterialSymbol name="trophy" size={BADGE_GLYPH_SIZE} />
              {t(`${K}.result.fastest`)}
            </Badge>
          ) : null}
          {winner && applied ? (
            <Badge variant="info">
              <MaterialSymbol name="done_all" size={BADGE_GLYPH_SIZE} />
              {t(`${K}.result.applied`)}
            </Badge>
          ) : null}
        </div>
        {c.bands ? <span className={FINDER_RESULT.BANDS}>{c.bands}</span> : null}
      </div>
      {ok ? (
        <div className={FINDER_RESULT.FIGURES}>
          <span className={FINDER_RESULT.DL}>
            <MaterialSymbol name="arrow_downward" size={FINDER_GLYPH.ARROW} aria-hidden="true" />
            <span className="sr-only">{t(`${K}.result.download`)}</span>
            {fmtMbps(c.dl_mbps ?? 0)}
          </span>
          {c.ul_mbps !== null ? (
            <span className={FINDER_RESULT.UL}>
              <MaterialSymbol name="arrow_upward" size={FINDER_GLYPH.ARROW} aria-hidden="true" />
              <span className="sr-only">{t(`${K}.result.upload`)}</span>
              {fmtMbps(c.ul_mbps)}
            </span>
          ) : null}
          <span className={FINDER_RESULT.UNIT}>Mbps</span>
          {c.ping_ms !== null ? (
            <span className={FINDER_RESULT.PING}>{t(`${K}.result.ping`, { ms: Math.round(c.ping_ms) })}</span>
          ) : null}
        </div>
      ) : (
        <Badge variant="destructive" className="flex-none">
          <MaterialSymbol name="signal_disconnected" size={BADGE_GLYPH_SIZE} />
          {t(`${K}.result.no_connection`)}
        </Badge>
      )}
    </div>
  );
}

function LoadedCard({
  K,
  onFinished,
  state,
  save,
  run,
  stop,
  starting,
}: {
  K: string;
  onFinished?: () => void;
  state: BandFinderState;
  save: (c: BandFinderConfig) => ReturnType<ReturnType<typeof useBandFinder>["save"]>;
  run: ReturnType<typeof useBandFinder>["run"];
  stop: ReturnType<typeof useBandFinder>["stop"];
  starting: boolean;
}) {
  const { t, i18n } = useTranslation("cellular");
  const locale = i18n.language;
  const saved = state.config;
  const [edits, setEdits] = useState<Partial<BandFinderConfig>>({});
  const draft = useMemo(() => ({ ...saved, ...edits }), [saved, edits]);
  const dirty = (Object.keys(draft) as (keyof BandFinderConfig)[]).some((k) => draft[k] !== saved[k]);
  const set = <F extends keyof BandFinderConfig>(f: F, v: BandFinderConfig[F]) => setEdits((p) => ({ ...p, [f]: v }));

  const [isSaving, setIsSaving] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { saved: savedFlash, markSaved } = useSaveFlash();

  const running = state.running;
  const last = state.last;
  const reasonText = useCallback(
    (code: string) => (code ? t(`finder_reason.${code}`, { defaultValue: code }) : ""),
    [t],
  );
  // Armed by a run this page started: holds the previous result's start time, so a result loaded on mount never toasts.
  const armed = useRef<{ prev: number | null } | null>(null);
  useEffect(() => {
    const a = armed.current;
    if (!a || running || starting) return;
    armed.current = null;
    onFinished?.();
    if (!last || last.started === a.prev) {
      toast.error(t(`${K}.toast.not_started`), { id: `${K}:none` });
      return;
    }
    const id = `${K}:${last.started}`;
    if (last.status === "done") {
      toast.success(
        last.winner === null
          ? last.reason === "cpu_limit"
            ? reasonText(last.reason)
            : t(`${K}.toast.done_no_winner`)
          : last.applied
            ? t(`${K}.toast.done_applied`)
            : t(`${K}.toast.done_found`),
        { id },
      );
    } else if (last.status !== "stopped") {
      toast.error(t(`${K}.toast.run_${last.status}`), { id, description: reasonText(last.reason) || undefined });
    }
  }, [running, starting, last, t, K, onFinished, reasonText]);

  const busy = isSaving || isStarting || isStopping;

  const handleSave = async () => {
    setIsSaving(true);
    const res = await save(draft);
    setIsSaving(false);
    if (res.ok) {
      setEdits({});
      markSaved();
      toast.success(t(`${K}.toast.saved`));
    } else {
      toast.error(t(`${K}.toast.save_failed`), { description: res.detail || undefined });
    }
  };

  const handleRun = async () => {
    setConfirmOpen(false);
    setIsStarting(true);
    armed.current = { prev: last?.started ?? null };
    const res = await run();
    setIsStarting(false);
    if (res.ok) {
      toast.success(t(`${K}.toast.started`));
    } else {
      armed.current = null;
      toast.error(t(`${K}.toast.start_failed`), { description: res.detail || undefined });
    }
  };

  const handleStop = async () => {
    setIsStopping(true);
    armed.current = null;
    const res = await stop();
    setIsStopping(false);
    if (res.ok) toast.success(t(`${K}.toast.stopped`));
    else toast.error(t(`${K}.toast.stop_failed`), { description: res.detail || undefined });
  };

  const stateKey = running || starting ? "running" : saved.enabled ? "scheduled" : "off";
  const stateBadge = FINDER_STATE_BADGE[stateKey];
  const chip = (
    <Badge variant={stateBadge.variant} className="flex-none">
      <MaterialSymbol
        name={stateBadge.glyph}
        size={BADGE_GLYPH_SIZE}
        className={stateBadge.spin ? "motion-safe:animate-spin" : undefined}
      />
      {t(`${K}.state.${stateKey}`)}
    </Badge>
  );

  const progress = state.progress;
  const footStatus = dirty
    ? t(`${K}.unsaved`)
    : !running && saved.enabled && state.next_run
      ? t(`${K}.next_run`, { when: fmtWhen(state.next_run, locale) })
      : null;

  return (
    <Card className={BAND_CARD}>
      <CardHead K={K} chip={chip} />
      <CardContent className={cn(CARD_PAD, FINDER_BODY)}>
        <div className={FINDER_GROUP}>
          <div className={FINDER_ROW.ROOT}>
            <div className={FINDER_ROW.TEXT}>
              <span className={FINDER_ROW.LABEL}>{t(`${K}.enable_label`)}</span>
              <span className={FINDER_ROW.CONSEQUENCE}>{t(`${K}.consequence`)}</span>
            </div>
            <div className={FINDER_ROW.CONTROL}>
              <SegmentedField
                value={draft.enabled ? "on" : "off"}
                onValueChange={(v) => set("enabled", v === "on")}
                options={[
                  { value: "off", label: t(`${K}.off`) },
                  { value: "on", label: t(`${K}.on`) },
                ]}
                ariaLabel={t(`${K}.enable_label`)}
                breakpoint="never"
                disabled={busy}
                glyph={renderCheckGlyph}
              />
            </div>
          </div>

          <div className={FINDER_ROW.ROOT}>
            <div className={FINDER_ROW.TEXT}>
              <span className={FINDER_ROW.LABEL}>{t(`${K}.mode_label`)}</span>
              <span className={FINDER_ROW.CONSEQUENCE}>
                {t(draft.apply_best ? `${K}.mode_apply_consequence` : `${K}.mode_report_consequence`)}
              </span>
            </div>
            <div className={FINDER_ROW.CONTROL}>
              <SegmentedField
                value={draft.apply_best ? "apply" : "report"}
                onValueChange={(v) => set("apply_best", v === "apply")}
                options={[
                  { value: "report", label: t(`${K}.mode_report`) },
                  { value: "apply", label: t(`${K}.mode_apply`) },
                ]}
                ariaLabel={t(`${K}.mode_label`)}
                breakpoint="sm"
                disabled={busy}
                glyph={renderCheckGlyph}
              />
            </div>
          </div>

          <div className={FINDER_ROW.ROOT}>
            <div className={FINDER_ROW.TEXT}>
              <span className={FINDER_ROW.LABEL}>{t(`${K}.schedule_label`)}</span>
            </div>
            <div className={FINDER_ROW.CONTROL}>
              <Select value={String(draft.day)} onValueChange={(v) => v && set("day", Number(v))} disabled={busy}>
                <SelectTrigger host="container" className={FINDER_SELECT.DAY} aria-label={t(`${K}.day_label`)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-tile">
                  {DAY_ORDER.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {d === 7 ? t(`${K}.every_day`) : weekdayName(d, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={String(draft.hour)} onValueChange={(v) => v && set("hour", Number(v))} disabled={busy}>
                <SelectTrigger host="container" className={FINDER_SELECT.HOUR} aria-label={t(`${K}.hour_label`)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-tile">
                  {Array.from({ length: 24 }, (_, h) => (
                    <SelectItem key={h} value={String(h)}>
                      {hourName(h, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <div className={FINDER_COLUMN}>
          {running || starting ? (
            <div className={FINDER_PROGRESS.ROOT} role="status">
              <MaterialSymbol
                name="progress_activity"
                size={FINDER_GLYPH.PROGRESS}
                className="flex-none text-primary-on-surface motion-safe:animate-spin"
              />
              <div className={FINDER_PROGRESS.TEXT}>
                <span className={FINDER_PROGRESS.STEP}>
                  {progress
                    ? t(`${K}.progress.step`, { step: progress.step, total: progress.total })
                    : t(`${K}.progress.starting`)}
                </span>
                {progress?.phase === "client" ? <span className={FINDER_PROGRESS.LABEL}>{t("finder_client.measuring")}</span> : null}
                {progress?.label ? <span className={FINDER_PROGRESS.LABEL}>{candidateLabel(K, progress.label, t)}</span> : null}
              </div>
              {progress && progress.total > 0 ? (
                <div className={FINDER_PROGRESS.DOTS} aria-hidden="true">
                  {Array.from({ length: progress.total }, (_, i) => (
                    <span
                      key={i}
                      className={cn(FINDER_PROGRESS.DOT, i < progress.step ? FINDER_PROGRESS.DOT_DONE : FINDER_PROGRESS.DOT_TODO)}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5">
            <div className={FINDER_SECTION.HEAD}>
              <span className={FINDER_SECTION.LABEL}>{t(`${K}.last_run`)}</span>
              {last ? (
                <>
                  <span className={FINDER_SECTION.WHEN}>{fmtWhen(last.started, locale)}</span>
                  <Badge variant={FINDER_RUN_BADGE[last.status].variant}>
                    <MaterialSymbol name={FINDER_RUN_BADGE[last.status].glyph} size={BADGE_GLYPH_SIZE} />
                    {t(`${K}.run_status.${last.status}`)}
                  </Badge>
                </>
              ) : null}
            </div>
            {!last ? (
              <p className={FINDER_SECTION.REASON}>{t(`${K}.never_run`)}</p>
            ) : (
              <>
                {last.reason && last.status !== "done" ? <p className={FINDER_SECTION.REASON}>{reasonText(last.reason)}</p> : null}
                {last.status === "done" && last.winner === null && last.candidates.length > 0 ? (
                  <p className={FINDER_SECTION.REASON}>
                    {last.reason === "cpu_limit" ? reasonText(last.reason) : t(`${K}.result.no_winner`)}
                  </p>
                ) : null}
                {last.candidates.length > 0 ? (
                  <div className={FINDER_RESULT.STACK}>
                    {last.candidates.map((c, i) => (
                      <ResultRow K={K} key={`${i}-${c.label}`} c={c} winner={last.winner === i} applied={last.applied} />
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </CardContent>

      <CardFoot
        className={CARD_PAD}
        status={footStatus}
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" size="action" onClick={() => setEdits({})} disabled={busy}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            {running ? (
              <Button type="button" variant="tonal-neutral" size="action" onClick={() => void handleStop()} disabled={busy}>
                <MaterialSymbol
                  name={isStopping ? "progress_activity" : "block"}
                  size={18}
                  className={isStopping ? "motion-safe:animate-spin" : undefined}
                />
                {t(`${K}.stop`)}
              </Button>
            ) : (
              <Button
                type="button"
                variant="tonal-neutral"
                size="action"
                onClick={() => setConfirmOpen(true)}
                disabled={busy || dirty || starting}
                title={dirty ? t(`${K}.run_blocked_dirty`) : undefined}
              >
                <MaterialSymbol
                  name={isStarting || starting ? "progress_activity" : "play_arrow"}
                  size={18}
                  className={isStarting || starting ? "motion-safe:animate-spin" : undefined}
                />
                {t(`${K}.run_now`)}
              </Button>
            )}
            <SaveButton
              isSaving={isSaving}
              saved={savedFlash}
              label={t(`${K}.save`)}
              blockedReason={dirty ? null : t(`${K}.blocked_clean`)}
              onClick={() => void handleSave()}
              disabled={busy}
              size="action"
            />
          </>
        }
      />

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${K}.confirm.title`)}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-3 text-sm">
                <p>{t(`${K}.confirm.description`)}</p>
                <p className="text-on-surface font-medium">{t("finder_client.keep_open")}</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t(`${K}.confirm.cancel`)}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleRun();
              }}
            >
              {t(`${K}.run_now`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function SkeletonCard({ K }: { K: string }) {
  return (
    <Card className={BAND_CARD} aria-hidden="true">
      <CardHead K={K} />
      <CardContent className={cn(CARD_PAD, FINDER_BODY)}>
        <div className={FINDER_GROUP}>
          {[0, 1, 2].map((i) => (
            <div key={i} className={FINDER_ROW.ROOT}>
              <div className={FINDER_ROW.TEXT}>
                <Skeleton className={FINDER_SKELETON.LABEL} />
                {i < 2 ? <Skeleton className={FINDER_SKELETON.CONSEQUENCE} /> : null}
              </div>
              <div className={FINDER_ROW.CONTROL}>
                <Skeleton className={FINDER_SKELETON.CONTROL} />
              </div>
            </div>
          ))}
        </div>
        <div className={FINDER_RESULT.STACK}>
          {[0, 1].map((i) => (
            <div key={i} className={FINDER_RESULT.ROW}>
              <Skeleton className={FINDER_SKELETON.ROW_TEXT} />
              <Skeleton className={FINDER_SKELETON.ROW_FIGURES} />
            </div>
          ))}
        </div>
      </CardContent>
      <div className={cn(CARD_PAD, CARD_FOOT)}>
        <div className={CARD_FOOT_ACTIONS}>
          <Skeleton className={FINDER_SKELETON.ACTION} />
          <Skeleton className={FINDER_SKELETON.ACTION} />
        </div>
      </div>
    </Card>
  );
}

export function BandFinderCard({ kind = "band", onFinished }: { kind?: FinderKind; onFinished?: () => void }) {
  const { t } = useTranslation("cellular");
  const K = KEY[kind];
  const bf = useBandFinder(kind);

  if (bf.state) {
    return <LoadedCard K={K} onFinished={onFinished} state={bf.state} save={bf.save} run={bf.run} stop={bf.stop} starting={bf.starting} />;
  }
  if (bf.isLoading) return <SkeletonCard K={K} />;
  return (
    <Card className={BAND_CARD}>
      <CardHead K={K} />
      <CardContent className={cn(CARD_PAD, "flex flex-col items-start gap-3")}>
        <Badge variant="destructive">
          <MaterialSymbol name="error" size={BADGE_GLYPH_SIZE} />
          {t(`${K}.load_failed`)}
        </Badge>
        <Button type="button" variant="tonal-neutral" size="action" onClick={() => void bf.refresh()}>
          <MaterialSymbol name="refresh" size={18} />
          {t(`${K}.retry`)}
        </Button>
      </CardContent>
    </Card>
  );
}

export default BandFinderCard;
