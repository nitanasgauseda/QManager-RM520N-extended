"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CARD_FOOT, CARD_FOOT_ACTIONS, CardFoot } from "@/components/ui/card-foot";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { Skeleton } from "@/components/ui/skeleton";
import type { GnssConfig, GnssEvent, GnssState, UseGnss } from "@/hooks/use-gnss";
import { cn } from "@/lib/utils";

import { CardHead, FootToggle, InterferenceBadge, K, fmtDuration, fmtWhen, type Translate } from "./parts";
import { BODY, CARD_PAD, EVENTS, NOTE, PEER_CARD, SKELETON } from "./shapes";

const SKELETON_EVENTS = 3;

function eventCaption(e: GnssEvent, t: Translate): string | null {
  if (e.prev && e.duration_s !== null) {
    return t(`${K}.interference.event_after`, {
      prev: t(`${K}.interference.state.${e.prev}`),
      duration: fmtDuration(e.duration_s, t),
    });
  }
  if (e.cn0_avg !== null && e.sats_view !== null) {
    return t(`${K}.interference.event_reading`, { cn0: Math.round(e.cn0_avg), sats: e.sats_view });
  }
  return null;
}

export function InterferenceCard({ state, save }: { state: GnssState; save: UseGnss["save"] }) {
  const { t, i18n } = useTranslation("cellular");
  const locale = i18n.language;
  const saved = state.config;
  const on = saved.enabled;
  const inter = state.status?.interference ?? null;

  const [edits, setEdits] = useState<Partial<Pick<GnssConfig, "jam_alerts">>>({});
  const draft = useMemo(() => ({ ...saved, ...edits }), [saved, edits]);
  const dirty = draft.jam_alerts !== saved.jam_alerts;
  const [isSaving, setIsSaving] = useState(false);
  const { saved: savedFlash, markSaved } = useSaveFlash();

  const handleSave = async () => {
    setIsSaving(true);
    const res = await save(draft);
    setIsSaving(false);
    if (res.ok) {
      setEdits({});
      markSaved();
      toast.success(t(draft.jam_alerts ? `${K}.toast.alerts_on` : `${K}.toast.alerts_off`));
    } else {
      toast.error(t(`${K}.toast.save_failed`), { description: res.detail || undefined });
    }
  };

  const events = [...state.events].sort((a, b) => b.t - a.t);

  let stateLine: string | null = null;
  if (!on) stateLine = t(`${K}.interference.off`);
  else if (inter?.state === "unknown") stateLine = t(`${K}.interference.learning`);
  else if (inter?.since) stateLine = t(`${K}.interference.since`, { when: fmtWhen(inter.since, locale) });

  return (
    <Card className={PEER_CARD}>
      <CardHead
        title={t(`${K}.interference.title`)}
        description={t(`${K}.interference.description`)}
        chip={on && inter ? <InterferenceBadge state={inter.state} /> : null}
        pad={CARD_PAD}
      />
      <CardContent className={cn(CARD_PAD, BODY)}>
        {stateLine ? <p className={NOTE}>{stateLine}</p> : null}
        <div className={EVENTS.SECTION}>
          <span className={EVENTS.HEAD}>{t(`${K}.interference.recent`)}</span>
          {events.length === 0 ? (
            <p className={EVENTS.EMPTY}>{t(`${K}.interference.empty`)}</p>
          ) : (
            <div className={EVENTS.LIST} role="list">
              {events.map((e) => {
                const caption = eventCaption(e, t);
                return (
                  <div key={`${e.t}-${e.state}`} className={EVENTS.ROW} role="listitem">
                    <div className={EVENTS.TEXT}>
                      <span className={EVENTS.WHEN}>{fmtWhen(e.t, locale)}</span>
                      {caption ? <span className={EVENTS.CAPTION}>{caption}</span> : null}
                    </div>
                    <InterferenceBadge state={e.state} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CardContent>
      <CardFoot
        className={CARD_PAD}
        liveStatus={false}
        status={
          <FootToggle
            label={t(`${K}.interference.alerts_label`)}
            value={draft.jam_alerts}
            onChange={(v) => setEdits({ jam_alerts: v })}
            disabled={isSaving}
          />
        }
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" size="action" onClick={() => setEdits({})} disabled={isSaving}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <SaveButton
              isSaving={isSaving}
              saved={savedFlash}
              label={t(`${K}.save`)}
              blockedReason={dirty ? null : t(`${K}.blocked_clean`)}
              onClick={() => void handleSave()}
              disabled={isSaving}
              size="action"
            />
          </>
        }
      />
    </Card>
  );
}

export function InterferenceCardSkeleton() {
  const { t } = useTranslation("cellular");
  return (
    <Card className={PEER_CARD} aria-hidden="true">
      <CardHead
        title={t(`${K}.interference.title`)}
        description={t(`${K}.interference.description`)}
        pad={CARD_PAD}
        chipSkeleton
      />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <Skeleton className={SKELETON.LINE} />
        <div className={EVENTS.SECTION}>
          <div className={EVENTS.HEAD}>
            <Skeleton className={SKELETON.LABEL} />
          </div>
          <div className={EVENTS.LIST}>
            {Array.from({ length: SKELETON_EVENTS }, (_, i) => (
              <Skeleton key={i} className={SKELETON.EVENT} />
            ))}
          </div>
        </div>
      </CardContent>
      <div className={cn(CARD_PAD, CARD_FOOT)}>
        <Skeleton className={SKELETON.CONTROL} />
        <div className={CARD_FOOT_ACTIONS}>
          <Skeleton className={SKELETON.ACTION} />
        </div>
      </div>
    </Card>
  );
}
