"use client";

import { useEffect, useRef, useState } from "react";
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
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CARD_FOOT, CARD_FOOT_ACTIONS, CardFoot } from "@/components/ui/card-foot";
import { HintIcon } from "@/components/ui/hint-icon";
import { MaterialSymbol, type MaterialSymbolName } from "@/components/ui/material-symbol";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SEGMENTED, SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { useStealthSms, type StealthState } from "@/hooks/use-stealth-sms";
import { cn } from "@/lib/utils";

import { HIDDEN, HIDDEN_SKELETON } from "./shapes";

const K = "sms.hidden";
/** How long a queued check or clear may take before the card gives up waiting. */
const WAIT_MS = 90_000;
const WAIT_POLL_MS = 2_500;
const TIP_LIMITS = ["stored_only", "no_body"] as const;

const glyph = (className: string) => (
  <MaterialSymbol name="check" filled size={SEGMENTED.GLYPH} aria-hidden="true" className={className} />
);

type Verdict = "off" | "running" | "never" | "clean" | "flagged" | "busy" | "error";
const VERDICT: Record<Verdict, { variant: BadgeVariant; glyph: MaterialSymbolName; spin?: boolean }> = {
  off: { variant: "muted", glyph: "do_not_disturb_on" },
  running: { variant: "info", glyph: "progress_activity", spin: true },
  never: { variant: "muted", glyph: "history" },
  clean: { variant: "success", glyph: "check_circle" },
  flagged: { variant: "warning", glyph: "warning" },
  busy: { variant: "muted", glyph: "schedule" },
  error: { variant: "destructive", glyph: "error" },
};

function verdictOf(s: StealthState): Verdict {
  if (s.running) return "running";
  if (!s.enabled) return "off";
  const l = s.last_check;
  if (!l) return "never";
  if (l.status !== "ok") return l.status;
  return s.log_total > 0 ? "flagged" : "clean";
}

type Pending = { kind: "check"; since: number; at: number } | { kind: "clear"; at: number };

function Header() {
  const { t } = useTranslation("cellular");
  return (
    <CardHeader className={HIDDEN.PAD}>
      <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
    </CardHeader>
  );
}

export function HiddenSmsCard() {
  const { t, i18n } = useTranslation("cellular");
  const api = useStealthSms();
  const s = api.state;
  const { saved, markSaved } = useSaveFlash();
  const [edit, setEdit] = useState<boolean | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const tRef = useRef(t);
  const refreshRef = useRef(api.refresh);
  useEffect(() => {
    tRef.current = t;
    refreshRef.current = api.refresh;
  });

  // A queued check or clear is done by the background worker; poll until it shows, then toast once.
  useEffect(() => {
    if (!pending) return;
    const settle = (ns: StealthState | null) => {
      if (!ns) return;
      const tt = tRef.current;
      const timedOut = Date.now() - pending.at > WAIT_MS;
      if (pending.kind === "check") {
        const l = ns.last_check;
        if (!ns.running && l && l.t > pending.since) {
          setPending(null);
          const id = `hidden-sms:check:${l.t}`;
          if (l.status === "ok") toast.success(tt(`${K}.toast.checked`, { count: l.scanned }), { id });
          else toast.error(tt(`${K}.toast.check_failed`), { id, description: tt(`${K}.status.${l.status}`) });
        } else if (timedOut) {
          setPending(null);
          toast.error(tt(`${K}.toast.check_timeout`));
        }
      } else if (ns.log_total === 0) {
        setPending(null);
        toast.success(tt(`${K}.toast.cleared`), { id: `hidden-sms:clear:${pending.at}` });
      } else if (timedOut) {
        setPending(null);
        toast.error(tt(`${K}.toast.clear_failed`));
      }
    };
    const id = window.setInterval(() => void refreshRef.current().then(settle), WAIT_POLL_MS);
    return () => window.clearInterval(id);
  }, [pending]);

  if (!s) {
    if (api.isLoading) {
      return (
        <Card className={HIDDEN.CARD} aria-busy="true">
          <Header />
          <CardContent className={cn(HIDDEN.PAD, HIDDEN.BODY)}>
            <div className={HIDDEN.PAIR}>
              <div className={HIDDEN.ROW}>
                <Skeleton className={HIDDEN_SKELETON.LABEL} />
                <Skeleton className={HIDDEN_SKELETON.CONTROL} />
              </div>
              <div className={HIDDEN.ROW}>
                <Skeleton className={HIDDEN_SKELETON.LABEL} />
                <Skeleton className={HIDDEN_SKELETON.CHIP} />
              </div>
            </div>
            <Skeleton className={cn(HIDDEN_SKELETON.LINE, "mx-1 mt-1")} />
            <Skeleton className={cn(HIDDEN_SKELETON.LINE, "mx-1 mt-1")} />
            <div className={HIDDEN.SECTION}>
              <Skeleton className={HIDDEN_SKELETON.EMPTY} />
            </div>
          </CardContent>
          <div className={cn(HIDDEN.PAD, CARD_FOOT)} aria-hidden="true">
            <div className={CARD_FOOT_ACTIONS}>
              <Skeleton className={HIDDEN_SKELETON.ACTION} />
            </div>
          </div>
        </Card>
      );
    }
    return (
      <Card className={HIDDEN.CARD}>
        <Header />
        <CardContent className={cn(HIDDEN.PAD, "flex flex-col items-start gap-3")}>
          <Badge variant="destructive">
            <MaterialSymbol name="error" size={HIDDEN.GLYPH} />
            {t(`${K}.load_failed`)}
          </Badge>
          <Button type="button" variant="tonal-neutral" size="action" onClick={() => void api.refresh()}>
            <MaterialSymbol name="refresh" size={HIDDEN.ACTION_GLYPH} />
            {t(`${K}.retry`)}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const enabled = edit ?? s.enabled;
  const dirty = enabled !== s.enabled;
  const busy = api.busy !== null;
  const verdict = verdictOf(s);
  const v = VERDICT[verdict];
  const when = (ts: number) =>
    new Date(ts * 1000).toLocaleString(i18n.language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const limit = (id: string) => t(`${K}.limits.${id}`, { defaultValue: s.limits.find((l) => l.id === id)?.text ?? "" });

  const onSave = async () => {
    const r = await api.save(enabled);
    if (!r.ok) {
      toast.error(t(`${K}.toast.save_failed`), { description: r.detail || undefined });
      return;
    }
    markSaved();
    setEdit(null);
    toast.success(t(enabled ? `${K}.toast.saved_on` : `${K}.toast.saved_off`));
  };
  const onCheck = async () => {
    const since = s.last_check?.t ?? 0;
    const r = await api.checkNow();
    if (r.ok) setPending({ kind: "check", since, at: Date.now() });
    else toast.error(t(`${K}.toast.check_failed`), { description: r.detail || undefined });
  };
  const onClear = async () => {
    const r = await api.clearLog();
    setConfirmClear(false);
    if (r.ok) setPending({ kind: "clear", at: Date.now() });
    else toast.error(t(`${K}.toast.clear_failed`), { description: r.detail || undefined });
  };

  const checking = pending?.kind === "check" || api.busy === "check_now";
  const clearing = pending?.kind === "clear" || api.busy === "clear_log";

  return (
    <Card className={HIDDEN.CARD}>
      <Header />
      <CardContent className={cn(HIDDEN.PAD, HIDDEN.BODY)}>
        <div className={HIDDEN.PAIR}>
          <div className={HIDDEN.ROW}>
            <span className={HIDDEN.ROW_LABEL}>{t(`${K}.enable`)}</span>
            <SegmentedField
              value={enabled ? "on" : "off"}
              onValueChange={(x) => setEdit(x === "on" ? (s.enabled ? null : true) : s.enabled ? false : null)}
              options={[
                { value: "off", label: t(`${K}.off`) },
                { value: "on", label: t(`${K}.on`) },
              ]}
              ariaLabel={t(`${K}.enable`)}
              breakpoint="never"
              disabled={busy}
              glyph={glyph}
            />
          </div>
          <div className={HIDDEN.ROW}>
            <span className={HIDDEN.ROW_LABEL}>{t(`${K}.last_check`)}</span>
            <span className={HIDDEN.ROW_VALUE} aria-live="polite">
              {s.last_check && verdict !== "running" ? <span className="truncate">{when(s.last_check.t)}</span> : null}
              <Badge variant={v.variant} className="flex-none">
                <MaterialSymbol
                  name={v.glyph}
                  size={HIDDEN.GLYPH}
                  className={v.spin ? "motion-safe:animate-spin" : undefined}
                />
                {t(`${K}.verdict.${verdict}`, { count: s.log_total })}
              </Badge>
            </span>
          </div>
        </div>
        <p className={HIDDEN.NOTE}>{t(`${K}.consequence`)}</p>
        <div className={HIDDEN.NOTE}>
          <span>{limit("consumed")}</span>
          <HintIcon label={t(`${K}.limits_label`)}>
            {TIP_LIMITS.map((id) => limit(id))
              .filter(Boolean)
              .join(" ")}
          </HintIcon>
        </div>

        <div className={HIDDEN.SECTION}>
          {s.log.length > 0 ? (
            <>
              <span className={HIDDEN.SECTION_LABEL}>{t(`${K}.log_label`, { count: s.log_total })}</span>
              <div className={HIDDEN.LIST}>
                {s.log.map((e, i) => (
                  <div key={`${e.t}:${e.sender}:${i}`} className={HIDDEN.LOG_ROW}>
                    <span className={HIDDEN.LOG_LEFT}>
                      <span className={HIDDEN.LOG_TIME}>{when(e.t)}</span>
                      {e.sender ? (
                        <span className={HIDDEN.LOG_SENDER}>{e.sender}</span>
                      ) : (
                        <span className="text-on-surface-variant truncate text-xs">{t(`${K}.unknown_sender`)}</span>
                      )}
                    </span>
                    <span className={HIDDEN.LOG_RIGHT}>
                      <Tag variant="neutral">{t(`${K}.kind.${e.kind}`)}</Tag>
                      {e.port !== null ? <span className={HIDDEN.LOG_PORT}>{t(`${K}.port`, { port: e.port })}</span> : null}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className={HIDDEN.EMPTY}>{t(s.enabled ? `${K}.empty` : `${K}.empty_off`)}</p>
          )}
        </div>
      </CardContent>
      <CardFoot
        className={HIDDEN.PAD}
        liveStatus={false}
        status={dirty ? <span>{t(`${K}.unsaved`)}</span> : undefined}
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={() => setEdit(null)}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="action"
              disabled={busy || !s.enabled || s.running || pending !== null}
              onClick={() => void onCheck()}
            >
              <MaterialSymbol
                name={checking ? "progress_activity" : "refresh"}
                size={HIDDEN.ACTION_GLYPH}
                className={checking ? "motion-safe:animate-spin" : undefined}
              />
              {t(`${K}.check_now`)}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="action"
              disabled={busy || s.log_total === 0 || pending !== null}
              onClick={() => setConfirmClear(true)}
            >
              <MaterialSymbol
                name={clearing ? "progress_activity" : "delete_sweep"}
                size={HIDDEN.ACTION_GLYPH}
                className={clearing ? "motion-safe:animate-spin" : undefined}
              />
              {t(`${K}.clear`)}
            </Button>
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={api.busy === "save"}
              saved={saved}
              blockedReason={dirty ? null : t(`${K}.blocked_clean`)}
              disabled={busy}
              onClick={() => void onSave()}
            />
          </>
        }
      />

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${K}.clear_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.clear_body`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("actions.cancel", { ns: "common" })}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                void onClear();
              }}
            >
              {t(`${K}.clear`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
