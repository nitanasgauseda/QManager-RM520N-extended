"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  ArrowRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  EqualIcon,
  Loader2Icon,
  RefreshCwIcon,
  RouterIcon,
  UnplugIcon,
} from "lucide-react";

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
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useIpRotate, type IpRotateConfig, type IpRotateResult } from "@/hooks/use-privacy";
import { cn } from "@/lib/utils";

import { CARD_PAD, CARD_SHELL } from "../shapes";
import { CardError, CardHead, CardSkeleton, Choice, K, OnOff, Row, fmtWhen, hourLabel } from "./parts";
import {
  ADDR_NEW,
  ADDR_OLD,
  ADDR_PAIR,
  BODY,
  COL,
  HISTORY,
  HISTORY_SKELETON_ROWS,
  NOTE,
  ROW_NONE,
  ROW_VALUE,
  SECTION,
  SECTION_LABEL,
  SELECT,
  SKELETON,
  SPLIT,
  VERDICT,
} from "./shapes";

const C = `${K}.ip_rotate`;
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const INTERVALS = Array.from({ length: 24 }, (_, h) => h + 1);
const KNOWN_ERRORS = new Set(["already_running", "busy", "reconnect_failed", "no_data_after", "read_failed", "stopped"]);
/** Steps the worker reports; anything else reads as plain "Working". */
const STEPS = 6;

type Outcome = "changed" | "same" | "failed";
const outcomeOf = (r: IpRotateResult): Outcome => (r.error ? "failed" : r.changed ? "changed" : "same");
const OUTCOME: Record<Outcome, { variant: BadgeVariant; Icon: typeof CircleCheckIcon }> = {
  changed: { variant: "success", Icon: CircleCheckIcon },
  same: { variant: "warning", Icon: EqualIcon },
  failed: { variant: "destructive", Icon: CircleXIcon },
};

function OutcomeBadge({ r }: { r: IpRotateResult }) {
  const { t } = useTranslation("system-settings");
  const o = outcomeOf(r);
  const { variant, Icon } = OUTCOME[o];
  return (
    <Badge variant={variant} className="flex-none">
      <Icon className="size-3" aria-hidden />
      {t(`${C}.outcome.${o}`)}
    </Badge>
  );
}

function AddrPair({ from, to }: { from: string | null; to: string | null }) {
  const { t } = useTranslation("system-settings");
  if (!from && !to) return <span className={ROW_NONE}>{t(`${C}.none`)}</span>;
  return (
    <span className={ADDR_PAIR}>
      <span className={ADDR_OLD}>{from ?? "—"}</span>
      <ArrowRightIcon className="text-on-surface-variant size-3.5 flex-none" aria-label={t(`${C}.became`)} />
      <span className={ADDR_NEW}>{to ?? "—"}</span>
    </span>
  );
}

export function IpRotateCard() {
  const { t, i18n } = useTranslation("system-settings");
  const api = useIpRotate();
  const s = api.state;
  const { saved, markSaved } = useSaveFlash();
  const [edits, setEdits] = useState<Partial<IpRotateConfig>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Armed by a run this page started: holds the last result's time before it, so a result loaded on mount never toasts.
  const armed = useRef<number | null>(null);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });
  const running = s?.running ?? false;
  const last = s?.last ?? null;
  useEffect(() => {
    if (armed.current === null || running || !last || last.t === armed.current) return;
    armed.current = null;
    const tt = tRef.current;
    const o = outcomeOf(last);
    const id = `ip-rotate:${last.t}`;
    if (o === "changed") toast.success(tt(`${C}.toast.changed`, { ip: last.new_v4 ?? last.new_v6 ?? "" }), { id });
    else if (o === "same") toast.error(tt(`${C}.toast.same`), { id });
    else toast.error(tt(`${C}.toast.failed`), { id, description: reason(tt, last.error) });
  }, [running, last]);

  if (!s) {
    if (api.isLoading) {
      return (
        <CardSkeleton card="ip_rotate" rows={3} left={<Skeleton className={cn(SKELETON.LINE, "mx-1 mt-2")} />}>
          <div className={SECTION}>
            <Skeleton className={cn(SKELETON.LABEL, "mx-1")} />
            {Array.from({ length: HISTORY_SKELETON_ROWS }).map((_, i) => (
              <Skeleton key={i} className={SKELETON.HISTORY} />
            ))}
          </div>
        </CardSkeleton>
      );
    }
    return <CardError card="ip_rotate" onRetry={() => void api.refresh()} />;
  }

  const draft: IpRotateConfig = { ...s.config, ...edits };
  const dirtyCount = (Object.keys(draft) as (keyof IpRotateConfig)[]).filter((k) => draft[k] !== s.config[k]).length;
  const busy = api.busy !== null;
  const set = <F extends keyof IpRotateConfig>(f: F, v: IpRotateConfig[F]) => setEdits((e) => ({ ...e, [f]: v }));

  const onSave = async () => {
    const r = await api.save(draft);
    if (!r.ok) {
      toast.error(t(`${C}.toast.save_failed`), { description: r.detail || undefined });
      return;
    }
    markSaved();
    setEdits({});
    toast.success(t(draft.enabled ? `${C}.toast.saved_on` : `${C}.toast.saved_off`));
  };

  const onNow = async () => {
    setConfirmOpen(false);
    const before = s.last?.t ?? 0;
    const r = await api.now();
    if (!r.ok) {
      toast.error(t(`${C}.toast.start_failed`), { description: reason(t, r.error) });
      return;
    }
    armed.current = before;
    toast.success(t(`${C}.toast.started`));
  };

  const step = s.progress && s.progress.step >= 1 && s.progress.step <= STEPS ? s.progress.step : null;

  return (
    <Card className={CARD_SHELL}>
      <CardHead card="ip_rotate" />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={SPLIT}>
          <div className={COL}>
            <Row label={t(`${C}.auto`)}>
              <OnOff label={t(`${C}.auto`)} value={draft.enabled} onChange={(v) => set("enabled", v)} disabled={busy} />
            </Row>
            <Row label={t(`${C}.mode`)}>
              <Choice
                label={t(`${C}.mode`)}
                value={draft.mode}
                options={[
                  { value: "interval", label: t(`${C}.mode_interval`) },
                  { value: "daily", label: t(`${C}.mode_daily`) },
                ]}
                onChange={(v) => set("mode", v)}
                disabled={busy || !draft.enabled}
              />
            </Row>
            {draft.mode === "interval" ? (
              <Row label={<span id="ipr-interval">{t(`${C}.every`)}</span>}>
                <Select
                  value={String(draft.interval_h)}
                  onValueChange={(v) => set("interval_h", Number(v))}
                  disabled={busy || !draft.enabled}
                >
                  <SelectTrigger aria-labelledby="ipr-interval" host="container" className={SELECT}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INTERVALS.map((h) => (
                      <SelectItem key={h} value={String(h)} className="tabular-nums">
                        {t(`${C}.hours`, { count: h })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Row>
            ) : (
              <Row label={<span id="ipr-hour">{t(`${C}.at`)}</span>}>
                <Select value={String(draft.hour)} onValueChange={(v) => set("hour", Number(v))} disabled={busy || !draft.enabled}>
                  <SelectTrigger aria-labelledby="ipr-hour" host="container" className={SELECT}>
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
              </Row>
            )}
            {s.config.enabled && s.next_run ? (
              <Row label={t(`${C}.next`)}>
                <span className={ROW_VALUE}>{fmtWhen(s.next_run, i18n.language)}</span>
              </Row>
            ) : null}

            <p className={cn(NOTE, "pt-2")}>{t(`${C}.consequence`)}</p>

            <div className={VERDICT} aria-live="polite">
              {s.running ? (
                <Badge variant="info">
                  <Loader2Icon className="size-3 motion-safe:animate-spin" aria-hidden />
                  {step ? t(`${C}.running_step`, { step, total: STEPS, label: t(`${C}.step.${step}`) }) : t(`${C}.running`)}
                </Badge>
              ) : null}
            </div>
          </div>

          <div className={COL}>
            {s.last && !s.running ? (
              <div className={SECTION}>
                <span className={SECTION_LABEL}>{t(`${C}.last`)}</span>
                <Row label={t(`${C}.when`)}>
                  <span className={ROW_VALUE}>
                    {fmtWhen(s.last.t, i18n.language)}
                    {s.last.duration_s !== null ? (
                      <span className="text-on-surface-variant ml-2 font-medium">
                        {t(`${C}.took`, { s: s.last.duration_s })}
                      </span>
                    ) : null}
                  </span>
                </Row>
                <Row label={t(`${C}.ipv4`)}>
                  <AddrPair from={s.last.old_v4} to={s.last.new_v4} />
                </Row>
                {s.last.old_v6 || s.last.new_v6 ? (
                  <Row label={t(`${C}.ipv6`)}>
                    <AddrPair from={s.last.old_v6} to={s.last.new_v6} />
                  </Row>
                ) : null}
                <div className={VERDICT}>
                  <OutcomeBadge r={s.last} />
                  {s.last.ippt && s.last.ippt_host_ok !== null ? (
                    s.last.ippt_host_ok === false ? (
                      <Badge variant="warning">
                        <UnplugIcon className="size-3" aria-hidden />
                        {t(`${C}.ippt_lost`)}
                      </Badge>
                    ) : (
                      <Badge variant="info">
                        <RouterIcon className="size-3" aria-hidden />
                        {t(`${C}.ippt_ok`)}
                      </Badge>
                    )
                  ) : null}
                  {s.last.error ? <span className={NOTE}>{reason(t, s.last.error)}</span> : null}
                </div>
              </div>
            ) : !s.last && !s.running ? (
              <p className={NOTE}>{t(`${C}.never`)}</p>
            ) : null}

            {s.history.length > 1 ? (
              <div className={SECTION}>
                <span className={SECTION_LABEL}>{t(`${C}.history`)}</span>
                <div className={HISTORY.LIST}>
                  {s.history.map((h) => (
                    <div key={h.t} className={HISTORY.ROW}>
                      <span className={HISTORY.DATE}>{fmtWhen(h.t, i18n.language)}</span>
                      <span className={HISTORY.RIGHT}>
                        {h.new_v4 && !h.error ? <span className={ADDR_PAIR}>{h.new_v4}</span> : null}
                        <OutcomeBadge r={h} />
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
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
            <Button
              type="button"
              variant="ghost"
              size="action"
              disabled={busy || s.running}
              onClick={() => setConfirmOpen(true)}
            >
              {api.busy === "now" || s.running ? (
                <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
              ) : (
                <RefreshCwIcon className="size-4" aria-hidden />
              )}
              {t(`${C}.now`)}
            </Button>
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={api.busy === "save"}
              saved={saved}
              disabled={dirtyCount === 0 || busy}
              onClick={() => void onSave()}
            />
          </>
        }
      />

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${C}.confirm_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${C}.confirm_body`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="action">{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              size="action"
              onClick={(e) => {
                e.preventDefault();
                void onNow();
              }}
            >
              {t(`${C}.now`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function reason(t: (k: string) => string, code: string | null): string | undefined {
  if (!code) return undefined;
  return KNOWN_ERRORS.has(code) ? t(`${C}.error.${code}`) : t(`${C}.error.other`);
}
