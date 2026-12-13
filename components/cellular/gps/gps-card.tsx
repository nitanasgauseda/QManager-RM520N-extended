"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CARD_FOOT, CARD_FOOT_ACTIONS, CardFoot } from "@/components/ui/card-foot";
import { HintIcon } from "@/components/ui/hint-icon";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import type { GnssConfig, GnssState, UseGnss } from "@/hooks/use-gnss";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

import { CardHead, FootToggle, K, fmtCoord, fmtWhen, renderCheckGlyph } from "./parts";
import {
  BADGE_GLYPH_SIZE,
  BODY,
  CONSEQUENCE,
  CONTROL_ROW,
  COPY_GLYPH_SIZE,
  FIX_BADGE,
  HERO_CARD,
  HERO_PAD,
  NOTE,
  RECEIPT,
  SKELETON,
} from "./shapes";

/** Under this speed the receiver is treated as standing still and speed stays hidden. */
const MOVING_KMH = 5;
const RECEIPT_ROWS = 5;

function Row({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={RECEIPT.ROW}>
      <span className={RECEIPT.KEY}>
        {label}
        {hint}
      </span>
      <span className={RECEIPT.VALUE}>{children}</span>
    </div>
  );
}

export function GpsCard({
  state,
  stale,
  save,
  setPower,
}: {
  state: GnssState;
  stale: boolean;
  save: UseGnss["save"];
  setPower: UseGnss["setPower"];
}) {
  const { t, i18n } = useTranslation("cellular");
  const locale = i18n.language;
  const saved = state.config;
  const status = state.status;

  const [edits, setEdits] = useState<Partial<Pick<GnssConfig, "time_sync">>>({});
  const draft = useMemo(() => ({ ...saved, ...edits }), [saved, edits]);
  const dirty = draft.time_sync !== saved.time_sync;
  const [isSaving, setIsSaving] = useState(false);
  const [pendingPower, setPendingPower] = useState<boolean | null>(null);
  const { saved: savedFlash, markSaved } = useSaveFlash();

  const on = saved.enabled;
  const busy = isSaving || pendingPower !== null;

  const handlePower = async (next: boolean) => {
    if (next === on) return;
    setPendingPower(next);
    const res = await setPower(next);
    setPendingPower(null);
    if (res.ok) toast.success(t(next ? `${K}.toast.turned_on` : `${K}.toast.turned_off`));
    else
      toast.error(t(next ? `${K}.toast.turn_on_failed` : `${K}.toast.turn_off_failed`), {
        description: res.detail || undefined,
      });
  };

  const handleSave = async () => {
    setIsSaving(true);
    const res = await save(draft);
    setIsSaving(false);
    if (res.ok) {
      setEdits({});
      markSaved();
      toast.success(t(`${K}.toast.time_sync_saved`));
    } else {
      toast.error(t(`${K}.toast.save_failed`), { description: res.detail || undefined });
    }
  };

  const handleCopy = async (lat: number, lon: number) => {
    const ok = await copyText(`${fmtCoord(lat)}, ${fmtCoord(lon)}`);
    if (ok) toast.success(t(`${K}.toast.position_copied`));
    else toast.error(t(`${K}.toast.copy_failed`));
  };

  const fixKey = !on ? null : !status || !status.running ? "starting" : status.fix;
  const fixBadge = fixKey ? FIX_BADGE[fixKey] : null;
  const chip = (
    <div className="flex flex-wrap items-center gap-1.5">
      {stale ? (
        <Badge variant="warning">
          <MaterialSymbol name="cloud_off" size={BADGE_GLYPH_SIZE} />
          {t(`${K}.stale`)}
        </Badge>
      ) : null}
      {fixBadge && fixKey ? (
        <Badge variant={fixBadge.variant}>
          <MaterialSymbol
            name={fixBadge.glyph}
            size={BADGE_GLYPH_SIZE}
            className={fixBadge.spin ? "motion-safe:animate-spin" : undefined}
          />
          {t(`${K}.fix.${fixKey}`)}
        </Badge>
      ) : null}
    </div>
  );

  const pos =
    status && status.fix !== "none" && status.lat !== null && status.lon !== null
      ? { lat: status.lat, lon: status.lon }
      : null;
  const hasFix = pos !== null;
  const dash = "—";

  let clockLine: string;
  if (!saved.time_sync) clockLine = t(`${K}.clock.off`);
  else if (status?.time_synced_at) clockLine = t(`${K}.clock.synced`, { when: fmtWhen(status.time_synced_at, locale) });
  else if (status?.clock_offset_s !== null && status?.clock_offset_s !== undefined)
    clockLine =
      Math.abs(status.clock_offset_s) < 1
        ? t(`${K}.clock.matches`)
        : t(`${K}.clock.offset`, { s: Math.round(Math.abs(status.clock_offset_s)) });
  else clockLine = t(`${K}.clock.waiting`);

  return (
    <Card className={HERO_CARD}>
      <CardHead title={t(`${K}.receiver.title`)} description={t(`${K}.receiver.description`)} chip={chip} pad={HERO_PAD} />
      <CardContent className={cn(HERO_PAD, BODY)}>
        <div className={CONTROL_ROW.ROOT}>
          <span className={CONTROL_ROW.LABEL}>{t(`${K}.receiver.power_label`)}</span>
          <div className={CONTROL_ROW.CONTROL}>
            <SegmentedField
              value={(pendingPower ?? on) ? "on" : "off"}
              onValueChange={(v) => void handlePower(v === "on")}
              options={[
                { value: "off", label: t(`${K}.off`) },
                { value: "on", label: t(`${K}.on`) },
              ]}
              ariaLabel={t(`${K}.receiver.power_label`)}
              breakpoint="never"
              disabled={busy}
              glyph={renderCheckGlyph}
            />
          </div>
        </div>

        {!on ? (
          <p className={NOTE}>{t(`${K}.receiver.off_note`)}</p>
        ) : (
          <>
            {status?.running && status.fix === "none" ? (
              <p className={CONSEQUENCE}>{t(`${K}.receiver.no_fix`)}</p>
            ) : null}
            <div className={RECEIPT.STACK}>
              <Row label={t(`${K}.receiver.satellites`)}>
                {status?.sats_view !== null && status?.sats_view !== undefined
                  ? t(`${K}.receiver.satellites_value`, { used: status.sats_used ?? 0, view: status.sats_view })
                  : dash}
              </Row>
              <Row label={t(`${K}.receiver.signal`)}>
                {status?.cn0_avg !== null && status?.cn0_avg !== undefined ? (
                  <>
                    {Math.round(status.cn0_avg)}
                    <span className={RECEIPT.UNIT}>dB-Hz</span>
                  </>
                ) : (
                  dash
                )}
              </Row>
              <Row label={t(`${K}.receiver.position`)}>
                {pos ? (
                  <>
                    <span className="truncate">
                      {fmtCoord(pos.lat)}, {fmtCoord(pos.lon)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t(`${K}.receiver.copy_position`)}
                      onClick={() => void handleCopy(pos.lat, pos.lon)}
                    >
                      <MaterialSymbol name="content_copy" size={COPY_GLYPH_SIZE} />
                    </Button>
                  </>
                ) : (
                  dash
                )}
              </Row>
              <Row label={t(`${K}.receiver.altitude`)}>
                {status?.fix === "3d" && status.alt_m !== null ? (
                  <>
                    {Math.round(status.alt_m)}
                    <span className={RECEIPT.UNIT}>m</span>
                  </>
                ) : (
                  dash
                )}
              </Row>
              <Row
                label={t(`${K}.receiver.accuracy`)}
                hint={<HintIcon label={t(`${K}.receiver.hdop_hint_label`)}>{t(`${K}.receiver.hdop_hint`)}</HintIcon>}
              >
                {hasFix && status?.hdop !== null && status?.hdop !== undefined ? status.hdop.toFixed(1) : dash}
              </Row>
              {hasFix && status?.speed_kmh !== null && status?.speed_kmh !== undefined && status.speed_kmh >= MOVING_KMH ? (
                <Row label={t(`${K}.receiver.speed`)}>
                  {Math.round(status.speed_kmh)}
                  <span className={RECEIPT.UNIT}>km/h</span>
                </Row>
              ) : null}
            </div>
            <p className={NOTE}>{clockLine}</p>
          </>
        )}
      </CardContent>
      <CardFoot
        className={HERO_PAD}
        liveStatus={false}
        status={
          <FootToggle
            label={t(`${K}.receiver.time_sync_label`)}
            value={draft.time_sync}
            onChange={(v) => setEdits({ time_sync: v })}
            disabled={busy}
          />
        }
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
    </Card>
  );
}

export function GpsCardSkeleton() {
  const { t } = useTranslation("cellular");
  return (
    <Card className={HERO_CARD} aria-hidden="true">
      <CardHead
        title={t(`${K}.receiver.title`)}
        description={t(`${K}.receiver.description`)}
        pad={HERO_PAD}
        chipSkeleton
      />
      <CardContent className={cn(HERO_PAD, BODY)}>
        <div className={CONTROL_ROW.ROOT}>
          <Skeleton className={SKELETON.LABEL} />
          <Skeleton className={SKELETON.CONTROL} />
        </div>
        <div className={RECEIPT.STACK}>
          {Array.from({ length: RECEIPT_ROWS }, (_, i) => (
            <div key={i} className={RECEIPT.ROW}>
              <Skeleton className={SKELETON.LABEL} />
              <Skeleton className={SKELETON.VALUE} />
            </div>
          ))}
        </div>
        <Skeleton className={SKELETON.LINE} />
      </CardContent>
      <div className={cn(HERO_PAD, CARD_FOOT)}>
        <Skeleton className={SKELETON.CONTROL} />
        <div className={CARD_FOOT_ACTIONS}>
          <Skeleton className={SKELETON.ACTION} />
        </div>
      </div>
    </Card>
  );
}
