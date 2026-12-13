"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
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
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CARD_FOOT, CARD_FOOT_ACTIONS, CardFoot } from "@/components/ui/card-foot";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField } from "@/components/ui/segmented-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { GnssConfig, GnssState, GnssTrackPoint, UseGnss } from "@/hooks/use-gnss";
import { cn } from "@/lib/utils";
import { getSignalQuality, RSRP_THRESHOLDS, type SignalQuality } from "@/types/modem-status";

import { CardHead, K, fmtTime, renderCheckGlyph } from "./parts";
import {
  ACTION_GLYPH_SIZE,
  BODY,
  CARD_PAD,
  CONTROL_ROW,
  NOTE,
  PEER_CARD,
  SATS,
  SKELETON,
  TRACK,
  TRACK_TONE,
  type TrackTone,
} from "./shapes";

const TrackMap = dynamic(() => import("./track-map"), {
  ssr: false,
  loading: () => <Skeleton className={SKELETON.MAP} />,
});

const LEGEND: { tone: TrackTone; key: string }[] = [
  { tone: "quality-5", key: "excellent" },
  { tone: "quality-4", key: "good" },
  { tone: "quality-3", key: "fair" },
  { tone: "quality-2", key: "poor" },
  { tone: "quality-1", key: "bad" },
  { tone: "none", key: "none" },
];

/** RSRP stop to map dot; mirrors `qualityMeterTone()` but narrowed to the ramp. */
const QUALITY_TONE: Record<SignalQuality, TrackTone> = {
  excellent: "quality-5",
  good: "quality-4",
  fair: "quality-3",
  poor: "quality-2",
  bad: "quality-1",
  none: "none",
};
const toneOf = (p: GnssTrackPoint): TrackTone => QUALITY_TONE[getSignalQuality(p.rsrp, RSRP_THRESHOLDS)];

/** "YYYY-MM-DD" read as a local calendar day. */
function dayLabel(day: string, locale: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

type TrackLoad = { day: string; nonce: number; points: GnssTrackPoint[] | null };

export function TrackCard({
  state,
  save,
  clearTrack,
  loadTrack,
}: {
  state: GnssState;
  save: UseGnss["save"];
  clearTrack: UseGnss["clearTrack"];
  loadTrack: UseGnss["loadTrack"];
}) {
  const { t, i18n } = useTranslation("cellular");
  const locale = i18n.language;
  const saved = state.config;
  const days = state.track_days;

  const [edits, setEdits] = useState<Partial<Pick<GnssConfig, "track">>>({});
  const draft = useMemo(() => ({ ...saved, ...edits }), [saved, edits]);
  const dirty = draft.track !== saved.track;
  const [isSaving, setIsSaving] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { saved: savedFlash, markSaved } = useSaveFlash();
  const busy = isSaving || isClearing;

  const [selected, setSelected] = useState<string | null>(null);
  const day = selected && days.includes(selected) ? selected : (days[0] ?? null);
  const [nonce, setNonce] = useState(0);
  const [track, setTrack] = useState<TrackLoad | null>(null);

  useEffect(() => {
    if (!day) return;
    let cancelled = false;
    void loadTrack(day).then((points) => {
      if (!cancelled) setTrack({ day, nonce, points });
    });
    return () => {
      cancelled = true;
    };
  }, [day, nonce, loadTrack]);

  const loaded = track && track.day === day && track.nonce === nonce ? track : null;

  const handleSave = async () => {
    setIsSaving(true);
    const res = await save(draft);
    setIsSaving(false);
    if (res.ok) {
      setEdits({});
      markSaved();
      toast.success(t(draft.track ? `${K}.toast.track_on` : `${K}.toast.track_off`));
    } else {
      toast.error(t(`${K}.toast.save_failed`), { description: res.detail || undefined });
    }
  };

  const handleClear = async () => {
    if (!day) return;
    setConfirmOpen(false);
    setIsClearing(true);
    const res = await clearTrack(day);
    setIsClearing(false);
    if (res.ok) toast.success(t(`${K}.toast.track_cleared`, { day: dayLabel(day, locale) }));
    else toast.error(t(`${K}.toast.track_clear_failed`), { description: res.detail || undefined });
  };

  const describe = (p: GnssTrackPoint): string[] => {
    const lines = [fmtTime(p.t, locale)];
    if (p.rsrp !== null) lines.push(`RSRP ${Math.round(p.rsrp)} dBm`);
    if (p.sinr !== null) lines.push(`SINR ${Math.round(p.sinr)} dB`);
    const radio = [p.net, p.band].filter(Boolean).join(" ");
    if (radio) lines.push(radio);
    if (p.speed !== null) lines.push(`${Math.round(p.speed)} km/h`);
    return lines;
  };

  return (
    <Card className={PEER_CARD}>
      <CardHead title={t(`${K}.track.title`)} description={t(`${K}.track.description`)} pad={CARD_PAD} />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={CONTROL_ROW.ROOT}>
          <span className={CONTROL_ROW.LABEL}>{t(`${K}.track.logging_label`)}</span>
          <div className={CONTROL_ROW.CONTROL}>
            <SegmentedField
              value={draft.track ? "on" : "off"}
              onValueChange={(v) => setEdits({ track: v === "on" })}
              options={[
                { value: "off", label: t(`${K}.off`) },
                { value: "on", label: t(`${K}.on`) },
              ]}
              ariaLabel={t(`${K}.track.logging_label`)}
              breakpoint="never"
              disabled={busy}
              glyph={renderCheckGlyph}
            />
          </div>
        </div>
        <p className={NOTE}>{t(draft.track && !saved.enabled ? `${K}.track.needs_gps` : `${K}.track.logging_note`)}</p>

        {!day ? (
          <div className={SATS.EMPTY}>
            <span className={SATS.EMPTY_TITLE}>{t(`${K}.track.empty_title`)}</span>
            <span className={NOTE}>{t(`${K}.track.empty_hint`)}</span>
          </div>
        ) : (
          <>
            <div className={TRACK.TOOLBAR}>
              <Select value={day} onValueChange={(v) => v && setSelected(v)} disabled={busy}>
                <SelectTrigger className={TRACK.DAY_SELECT} aria-label={t(`${K}.track.day_label`)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-tile">
                  {days.map((d) => (
                    <SelectItem key={d} value={d}>
                      {dayLabel(d, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="tonal-neutral"
                size="action"
                onClick={() => setConfirmOpen(true)}
                disabled={busy}
              >
                <MaterialSymbol
                  name={isClearing ? "progress_activity" : "delete"}
                  size={ACTION_GLYPH_SIZE}
                  className={isClearing ? "motion-safe:animate-spin" : undefined}
                />
                {t(`${K}.track.clear_day`)}
              </Button>
              {loaded?.points ? (
                <span className={cn(TRACK.SUMMARY, "ml-auto")}>
                  {t(`${K}.track.points`, { n: loaded.points.length })}
                </span>
              ) : null}
            </div>

            {!loaded ? (
              <Skeleton className={SKELETON.MAP} />
            ) : loaded.points === null ? (
              <div className={SATS.EMPTY}>
                <span className={SATS.EMPTY_TITLE}>{t(`${K}.track.load_failed`)}</span>
                <Button type="button" variant="tonal-neutral" size="action" onClick={() => setNonce((n) => n + 1)}>
                  <MaterialSymbol name="refresh" size={ACTION_GLYPH_SIZE} />
                  {t(`${K}.retry`)}
                </Button>
              </div>
            ) : loaded.points.length === 0 ? (
              <div className={SATS.EMPTY}>
                <span className={SATS.EMPTY_TITLE}>{t(`${K}.track.no_points`)}</span>
              </div>
            ) : (
              <>
                <TrackMap
                  dayKey={day}
                  points={loaded.points}
                  home={state.home}
                  toneOf={toneOf}
                  describe={describe}
                  ariaLabel={t(`${K}.track.map_label`)}
                />
                <div className={TRACK.LEGEND}>
                  <span>{t(`${K}.track.legend`)}</span>
                  {LEGEND.map((l) => (
                    <span key={l.key} className={TRACK.LEGEND_ITEM}>
                      <span className={cn(TRACK.LEGEND_DOT, TRACK_TONE[l.tone].dot)} aria-hidden="true" />
                      {t(`${K}.track.quality.${l.key}`)}
                    </span>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </CardContent>
      <CardFoot
        className={CARD_PAD}
        status={dirty ? t(`${K}.unsaved`) : null}
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" size="action" onClick={() => setEdits({})} disabled={busy}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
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
            <AlertDialogTitle>{t(`${K}.track.confirm_title`)}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(`${K}.track.confirm_description`, { day: day ? dayLabel(day, locale) : "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t(`${K}.cancel`)}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                void handleClear();
              }}
            >
              {t(`${K}.track.clear_day`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function TrackCardSkeleton() {
  const { t } = useTranslation("cellular");
  return (
    <Card className={PEER_CARD} aria-hidden="true">
      <CardHead title={t(`${K}.track.title`)} description={t(`${K}.track.description`)} pad={CARD_PAD} />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={CONTROL_ROW.ROOT}>
          <Skeleton className={SKELETON.LABEL} />
          <Skeleton className={SKELETON.CONTROL} />
        </div>
        <Skeleton className={SKELETON.LINE} />
        <div className={TRACK.TOOLBAR}>
          <Skeleton className={SKELETON.CONTROL} />
          <Skeleton className={SKELETON.ACTION} />
        </div>
        <Skeleton className={SKELETON.MAP} />
      </CardContent>
      <div className={cn(CARD_PAD, CARD_FOOT)}>
        <div className={CARD_FOOT_ACTIONS}>
          <Skeleton className={SKELETON.ACTION} />
        </div>
      </div>
    </Card>
  );
}
