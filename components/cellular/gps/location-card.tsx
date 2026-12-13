"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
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
import { Input } from "@/components/ui/input";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import type { GnssConfig, GnssState, UseGnss } from "@/hooks/use-gnss";
import { cn } from "@/lib/utils";

import { CardHead, K, fmtCoord, renderCheckGlyph } from "./parts";
import { ACTION_GLYPH_SIZE, BODY, CARD_PAD, CONTROL_ROW, NOTE, LOCATION, PEER_CARD, RADIUS, RECEIPT, SKELETON } from "./shapes";

const RADIUS_MIN = 50;
const RADIUS_MAX = 50_000;

type GeoDraft = { geofence_enabled: boolean; radius: string };

export function LocationCard({
  state,
  save,
  setHome,
}: {
  state: GnssState;
  save: UseGnss["save"];
  setHome: UseGnss["setHome"];
}) {
  const { t } = useTranslation("cellular");
  const saved = state.config;
  const home = state.home;
  const on = saved.enabled;

  const base: GeoDraft = useMemo(
    () => ({ geofence_enabled: saved.geofence.enabled, radius: String(saved.geofence.radius_m) }),
    [saved.geofence.enabled, saved.geofence.radius_m],
  );
  const [edits, setEdits] = useState<Partial<GeoDraft>>({});
  const draft = { ...base, ...edits };
  const radius = Number(draft.radius);
  const radiusValid = /^\d+$/.test(draft.radius.trim()) && radius >= RADIUS_MIN && radius <= RADIUS_MAX;
  const dirty = draft.geofence_enabled !== base.geofence_enabled || draft.radius.trim() !== base.radius;

  const [isSaving, setIsSaving] = useState(false);
  const [isSettingHome, setIsSettingHome] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { saved: savedFlash, markSaved } = useSaveFlash();
  const busy = isSaving || isSettingHome;

  const handleSave = async () => {
    if (!radiusValid) return;
    setIsSaving(true);
    const next: GnssConfig = { ...saved, geofence: { enabled: draft.geofence_enabled, radius_m: radius } };
    const res = await save(next);
    setIsSaving(false);
    if (res.ok) {
      setEdits({});
      markSaved();
      toast.success(t(`${K}.toast.geofence_saved`));
    } else {
      toast.error(t(`${K}.toast.save_failed`), { description: res.detail || undefined });
    }
  };

  const handleSetHome = async () => {
    setConfirmOpen(false);
    setIsSettingHome(true);
    const res = await setHome();
    setIsSettingHome(false);
    if (res.ok) toast.success(t(`${K}.toast.home_set`));
    else toast.error(t(`${K}.toast.home_failed`), { description: res.detail || undefined });
  };

  return (
    <Card className={PEER_CARD}>
      <CardHead title={t(`${K}.location.title`)} description={t(`${K}.location.description`)} pad={CARD_PAD} />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={RECEIPT.STACK}>
          <div className={RECEIPT.ROW}>
            <span className={RECEIPT.KEY}>{t(`${K}.location.home`)}</span>
            <span className={RECEIPT.VALUE}>
              {home ? (
                `${fmtCoord(home.lat)}, ${fmtCoord(home.lon)}`
              ) : (
                <span className="text-on-surface-variant">{t(`${K}.location.not_set`)}</span>
              )}
            </span>
          </div>
          {home ? (
            <div className={RECEIPT.ROW}>
              <span className={RECEIPT.KEY}>{t(`${K}.location.source`)}</span>
              <span className={RECEIPT.VALUE}>
                {home.source === "gps" ? t(`${K}.location.source_gps`) : t(`${K}.location.source_map`)}
              </span>
            </div>
          ) : null}
        </div>
        {!home ? <p className={NOTE}>{t(`${K}.location.no_home`)}</p> : null}
        {!on ? <p className={NOTE}>{t(`${K}.location.needs_gps`)}</p> : null}
        <div className={LOCATION.ACTIONS}>
          <Button
            type="button"
            variant="tonal-neutral"
            size="action"
            onClick={() => setConfirmOpen(true)}
            disabled={busy || !on}
          >
            <MaterialSymbol
              name={isSettingHome ? "progress_activity" : "home"}
              size={ACTION_GLYPH_SIZE}
              className={isSettingHome ? "motion-safe:animate-spin" : undefined}
            />
            {t(`${K}.location.use_gps`)}
          </Button>
          <Button asChild variant="ghost" size="action">
            <Link href="/cellular/tower-map/">
              {t(`${K}.location.tower_map`)}
              <MaterialSymbol name="chevron_right" size={ACTION_GLYPH_SIZE} />
            </Link>
          </Button>
        </div>

        <div className={CONTROL_ROW.ROOT}>
          <span className={CONTROL_ROW.LABEL}>{t(`${K}.location.geofence_label`)}</span>
          <div className={CONTROL_ROW.CONTROL}>
            <SegmentedField
              value={draft.geofence_enabled ? "on" : "off"}
              onValueChange={(v) => setEdits((p) => ({ ...p, geofence_enabled: v === "on" }))}
              options={[
                { value: "off", label: t(`${K}.off`) },
                { value: "on", label: t(`${K}.on`) },
              ]}
              ariaLabel={t(`${K}.location.geofence_label`)}
              breakpoint="never"
              disabled={busy}
              glyph={renderCheckGlyph}
            />
          </div>
        </div>
        <div className={LOCATION.FIELD_GROUP}>
          <div className={CONTROL_ROW.ROOT}>
            <label htmlFor="gps-geofence-radius" className={CONTROL_ROW.LABEL}>
              {t(`${K}.location.radius_label`)}
            </label>
            <div className={CONTROL_ROW.CONTROL}>
              <Input
                id="gps-geofence-radius"
                inputMode="numeric"
                className={RADIUS.FIELD}
                value={draft.radius}
                onChange={(e) => setEdits((p) => ({ ...p, radius: e.target.value }))}
                aria-invalid={!radiusValid}
                aria-describedby={!radiusValid ? "gps-geofence-radius-error" : undefined}
                disabled={busy}
              />
              <span className={RADIUS.UNIT}>m</span>
            </div>
          </div>
          {!radiusValid ? (
            <p id="gps-geofence-radius-error" className={LOCATION.FIELD_ERROR}>
              {t(`${K}.location.radius_invalid`, { min: RADIUS_MIN, max: RADIUS_MAX })}
            </p>
          ) : null}
        </div>
        {draft.geofence_enabled && !home ? <p className={NOTE}>{t(`${K}.location.geofence_needs_home`)}</p> : null}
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
              blockedReason={!dirty ? t(`${K}.blocked_clean`) : !radiusValid ? t(`${K}.blocked_invalid`) : null}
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
            <AlertDialogTitle>{t(`${K}.location.confirm_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.location.confirm_description`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t(`${K}.cancel`)}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleSetHome();
              }}
            >
              {t(`${K}.location.use_gps`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function LocationCardSkeleton() {
  const { t } = useTranslation("cellular");
  return (
    <Card className={PEER_CARD} aria-hidden="true">
      <CardHead title={t(`${K}.location.title`)} description={t(`${K}.location.description`)} pad={CARD_PAD} />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={RECEIPT.ROW}>
          <Skeleton className={SKELETON.LABEL} />
          <Skeleton className={SKELETON.VALUE} />
        </div>
        <Skeleton className={SKELETON.ACTION} />
        {[0, 1].map((i) => (
          <div key={i} className={CONTROL_ROW.ROOT}>
            <Skeleton className={SKELETON.LABEL} />
            <Skeleton className={SKELETON.CONTROL} />
          </div>
        ))}
      </CardContent>
      <div className={cn(CARD_PAD, CARD_FOOT)}>
        <div className={CARD_FOOT_ACTIONS}>
          <Skeleton className={SKELETON.ACTION} />
        </div>
      </div>
    </Card>
  );
}
