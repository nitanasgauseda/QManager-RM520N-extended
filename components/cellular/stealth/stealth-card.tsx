"use client";

import { useState } from "react";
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
import { CardFoot } from "@/components/ui/card-foot";
import { HintIcon } from "@/components/ui/hint-icon";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useStealth, type StealthMode } from "@/hooks/use-stealth";
import { cn } from "@/lib/utils";

const K = "stealth";
const CARD = "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm";
const PAD = "px-7";
const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-field bg-surface-container px-4 py-[0.6875rem] @sm/card:rounded-pill";
const ROW_LABEL = "flex shrink-0 items-center gap-1.5 text-[0.8125rem] font-semibold leading-5 text-on-surface-variant";
const NOTE = "text-on-surface-variant px-1 text-sm leading-relaxed text-pretty";
const BADGE_GLYPH = 12;
const glyph = (c: string) => <MaterialSymbol name="check" size={SEGMENTED.GLYPH} className={c} />;

export function StealthCard() {
  const { t, i18n } = useTranslation("cellular");
  const api = useStealth();
  const s = api.state;
  const [mode, setMode] = useState<StealthMode>("rf_off");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const header = (
    <CardHeader className={PAD}>
      <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
    </CardHeader>
  );

  if (api.isLoading && !s) {
    return (
      <Card className={CARD} aria-busy="true">
        {header}
        <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
          <div className={ROW}>
            <Skeleton className="h-5 w-28 rounded-inline" />
            <Skeleton className="h-[2.625rem] w-40 rounded-pill" />
          </div>
          <Skeleton className="mt-2 h-10 rounded-field" />
        </CardContent>
        <CardFoot className={PAD} liveStatus={false} aria-hidden="true" actions={<Skeleton className="h-10 w-40 rounded-pill" />} />
      </Card>
    );
  }

  if (!s) {
    return (
      <Card className={CARD}>
        {header}
        <CardContent className={cn(PAD, "flex flex-col items-start gap-3")}>
          <Badge variant="destructive">
            <MaterialSymbol name="error" size={BADGE_GLYPH} />
            {t(`${K}.load_failed`)}
          </Badge>
          <Button type="button" variant="tonal-neutral" size="action" onClick={() => void api.refresh()}>
            {t(`${K}.retry`)}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const active = s.active;
  const activeMode = s.mode;
  const since = s.since ? new Date(s.since * 1000).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" }) : null;

  const onActivate = async () => {
    setConfirmOpen(false);
    const res = await api.turnOn(mode);
    if (res.ok) toast.success(t(`${K}.toast_radio_off`));
    else toast.error(t(`${K}.toast_radio_off_failed`), { description: res.detail || undefined });
  };
  const onRestore = async () => {
    const res = await api.turnOff();
    if (res.ok) toast.success(t(`${K}.toast_restored`));
    else toast.error(t(`${K}.toast_restore_failed`), { description: res.detail || undefined });
  };

  return (
    <Card className={CARD}>
      {header}
      <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
        {active ? (
          <>
            <div className="flex flex-wrap items-center gap-2 px-1 pb-1">
              <Badge variant="destructive">
                <MaterialSymbol name="signal_cellular_off" size={BADGE_GLYPH} />
                {since ? t(`${K}.active_since`, { when: since }) : t(`${K}.active`)}
              </Badge>
              <Badge variant="info">
                <MaterialSymbol name={activeMode === "deregister" ? "cell_tower" : "airplanemode_active"} size={BADGE_GLYPH} />
                {t(`${K}.mode.${activeMode}`)}
              </Badge>
            </div>
            <p className={NOTE}>{t(`${K}.active_note`)}</p>
          </>
        ) : (
          <>
            <div className={ROW}>
              <span className={ROW_LABEL}>
                {t(`${K}.mode_label`)}
                <HintIcon label={t(`${K}.mode_hint_label`)}>{t(`${K}.mode_hint`)}</HintIcon>
              </span>
              <SegmentedField
                value={mode}
                onValueChange={(v) => setMode(v as StealthMode)}
                options={[
                  { value: "rf_off", label: t(`${K}.mode.rf_off`) },
                  { value: "deregister", label: t(`${K}.mode.deregister`) },
                ]}
                ariaLabel={t(`${K}.mode_label`)}
                breakpoint="sm"
                disabled={api.busy !== null}
                glyph={glyph}
              />
            </div>
            <p className={NOTE}>{t(`${K}.consequence`)}</p>
          </>
        )}
      </CardContent>
      <CardFoot
        className={PAD}
        liveStatus={false}
        actions={
          active ? (
            <Button type="button" size="action" disabled={api.busy !== null} onClick={() => void onRestore()}>
              {api.busy === "off" ? (
                <MaterialSymbol name="progress_activity" size={16} className="motion-safe:animate-spin" />
              ) : (
                <MaterialSymbol name="settings_backup_restore" size={16} />
              )}
              {t(`${K}.restore`)}
            </Button>
          ) : (
            <Button type="button" variant="destructive" size="action" disabled={api.busy !== null} onClick={() => setConfirmOpen(true)}>
              {api.busy === "on" ? (
                <MaterialSymbol name="progress_activity" size={16} className="motion-safe:animate-spin" />
              ) : (
                <MaterialSymbol name="airplanemode_active" size={16} />
              )}
              {t(`${K}.turn_off`)}
            </Button>
          )
        }
      />

      <AlertDialog open={confirmOpen} onOpenChange={(o) => api.busy === null && setConfirmOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${K}.confirm_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.confirm_body`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="action" disabled={api.busy !== null}>
              {t(`${K}.cancel`)}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="action"
              disabled={api.busy !== null}
              onClick={(e) => {
                e.preventDefault();
                void onActivate();
              }}
            >
              {t(`${K}.confirm_turn_off`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
