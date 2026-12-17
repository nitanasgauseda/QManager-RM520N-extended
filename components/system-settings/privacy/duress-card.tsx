"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CircleDashedIcon, KeyRoundIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";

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
import { Card, CardContent } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { Checkbox } from "@/components/ui/checkbox";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { Skeleton } from "@/components/ui/skeleton";
import { DURESS_ACTIONS, useDuress, type DuressAction, type DuressActions } from "@/hooks/use-privacy";
import { cn } from "@/lib/utils";

import { PasswordInput } from "../password-input";
import { CARD_PAD, CARD_SHELL, NOTICE } from "../shapes";
import { CardError, CardHead, CardSkeleton, K, OnOff, Row, fmtWhen } from "./parts";
import {
  BODY,
  CHECKS,
  FIELD_ERROR,
  FIELD_LABEL,
  FIELD_STACK,
  NOTE,
  SECTION,
  SECTION_LABEL,
  SKELETON,
  SPLIT,
} from "./shapes";

const C = `${K}.duress`;
const MIN_LEN = 8;
const KNOWN_ERRORS = new Set(["same_as_main", "wrong_current", "missing_current", "password_short", "invalid_password", "no_password", "missing_password"]);

export function DuressCard() {
  const { t, i18n } = useTranslation("system-settings");
  const api = useDuress();
  const s = api.state;
  const { saved, markSaved } = useSaveFlash();
  const [enabledEdit, setEnabledEdit] = useState<boolean | null>(null);
  const [actionEdits, setActionEdits] = useState<Partial<DuressActions>>({});
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [cur, setCur] = useState("");
  const [clearOpen, setClearOpen] = useState(false);

  if (!s) {
    if (api.isLoading) {
      return (
        <CardSkeleton
          card="duress"
          rows={1}
          left={
            <div className={cn(CHECKS.LIST, "pt-3")}>
              {DURESS_ACTIONS.map((a) => (
                <Skeleton key={a} className={SKELETON.CHECK} />
              ))}
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            <Skeleton className={SKELETON.FIELD} />
            <Skeleton className={SKELETON.FIELD} />
          </div>
        </CardSkeleton>
      );
    }
    return <CardError card="duress" onRetry={() => void api.refresh()} />;
  }

  const enabled = enabledEdit ?? s.enabled;
  const actions: DuressActions = { ...s.actions, ...actionEdits };
  const configDirty = enabled !== s.enabled || DURESS_ACTIONS.some((a) => actions[a] !== s.actions[a]);
  const pwDirty = pw !== "" || pw2 !== "" || cur !== "";
  const pwShort = pw !== "" && pw.length < MIN_LEN;
  const pwMismatch = pw2 !== "" && pw !== pw2;
  const pwIncomplete = pwDirty && (pw === "" || pw2 === "" || cur === "");
  const willHaveHash = s.hash_set || (pw !== "" && !pwShort && !pwMismatch && !pwIncomplete);
  const dirty = configDirty || pwDirty;
  const busy = api.busy !== null;

  const blockedReason = !dirty
    ? t(`${K}.blocked_clean`)
    : pwShort || pwMismatch || pwIncomplete
      ? t(`${C}.blocked_password`)
      : enabled && !willHaveHash
        ? t(`${C}.blocked_no_password`)
        : null;

  const discard = () => {
    setEnabledEdit(null);
    setActionEdits({});
    setPw("");
    setPw2("");
    setCur("");
  };

  const onSave = async () => {
    if (pw !== "") {
      const r = await api.setPassword(cur, pw);
      if (!r.ok) {
        toast.error(t(`${C}.toast.password_failed`), { description: reason(t, r.error) });
        return;
      }
      setPw("");
      setPw2("");
      setCur("");
    }
    if (configDirty) {
      const r = await api.save(enabled, actions);
      if (!r.ok) {
        toast.error(t(`${C}.toast.save_failed`), { description: reason(t, r.error) });
        return;
      }
    } else {
      await api.refresh();
    }
    setEnabledEdit(null);
    setActionEdits({});
    markSaved();
    toast.success(
      t(!configDirty ? `${C}.toast.password_set` : enabled ? `${C}.toast.saved_on` : `${C}.toast.saved_off`),
    );
  };

  const onClear = async () => {
    setClearOpen(false);
    const r = await api.clear();
    if (r.ok) {
      discard();
      toast.success(t(`${C}.toast.cleared`));
    } else {
      toast.error(t(`${C}.toast.clear_failed`), { description: reason(t, r.error) });
    }
  };

  const toggle = (a: DuressAction, v: boolean) =>
    setActionEdits((e) => {
      const next = { ...e, [a]: v };
      if (v === s.actions[a]) delete next[a];
      return next;
    });

  return (
    <Card className={CARD_SHELL}>
      <CardHead card="duress" />
      <CardContent className={cn(CARD_PAD, BODY)}>
        {s.fired_at ? (
          <div className={cn(NOTICE.BOX, NOTICE.STALE, "mb-2")} role="status">
            <TriangleAlertIcon className={NOTICE.GLYPH} aria-hidden />
            <span className={NOTICE.TEXT}>{t(`${C}.fired`, { when: fmtWhen(s.fired_at, i18n.language) })}</span>
          </div>
        ) : null}

        <div className={SPLIT}>
          <div className="flex min-w-0 flex-col gap-[0.3125rem]">
            <Row label={t(`${C}.enable`)}>
              <OnOff
                label={t(`${C}.enable`)}
                value={enabled}
                onChange={(v) => setEnabledEdit(v === s.enabled ? null : v)}
                disabled={busy}
              />
            </Row>
            <p className={cn(NOTE, "py-1")}>{t(`${C}.consequence`)}</p>
            <div className={SECTION}>
              <span className={SECTION_LABEL}>{t(`${C}.actions_label`)}</span>
              <div className={CHECKS.LIST}>
                {DURESS_ACTIONS.map((a) => (
                  <label key={a} htmlFor={`duress-${a}`} className={cn(CHECKS.ROW, "cursor-pointer")}>
                    <Checkbox
                      id={`duress-${a}`}
                      className={CHECKS.BOX}
                      checked={actions[a]}
                      onCheckedChange={(v) => toggle(a, v === true)}
                      disabled={busy}
                    />
                    <span className={CHECKS.TEXT}>
                      <span className={CHECKS.LABEL}>{t(`${C}.action.${a}`)}</span>
                      {a === "airplane" ? <span className={CHECKS.WARN}>{t(`${C}.airplane_warning`)}</span> : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className={SECTION_LABEL}>{t(`${C}.password_label`)}</span>
              {s.hash_set ? (
                <Badge variant="info">
                  <KeyRoundIcon className="size-3" aria-hidden />
                  {t(`${C}.password_set`)}
                </Badge>
              ) : (
                <Badge variant="muted">
                  <CircleDashedIcon className="size-3" aria-hidden />
                  {t(`${C}.password_none`)}
                </Badge>
              )}
            </div>
            <div className={FIELD_STACK}>
              <label htmlFor="duress-cur" className={FIELD_LABEL}>
                {t(`${C}.current_password`)}
              </label>
              <PasswordInput
                id="duress-cur"
                value={cur}
                onChange={setCur}
                autoComplete="current-password"
                disabled={busy}
              />
            </div>
            <div className={FIELD_STACK}>
              <label htmlFor="duress-pw" className={FIELD_LABEL}>
                {t(`${C}.new_password`)}
              </label>
              <PasswordInput
                id="duress-pw"
                value={pw}
                onChange={setPw}
                autoComplete="new-password"
                disabled={busy}
                invalid={pwShort}
                describedBy={pwShort ? "duress-pw-error" : undefined}
              />
              {pwShort ? (
                <span id="duress-pw-error" className={FIELD_ERROR}>
                  {t(`${C}.too_short`, { n: MIN_LEN })}
                </span>
              ) : null}
            </div>
            <div className={FIELD_STACK}>
              <label htmlFor="duress-pw2" className={FIELD_LABEL}>
                {t(`${C}.confirm`)}
              </label>
              <PasswordInput
                id="duress-pw2"
                value={pw2}
                onChange={setPw2}
                autoComplete="new-password"
                disabled={busy}
                invalid={pwMismatch}
                describedBy={pwMismatch ? "duress-pw2-error" : undefined}
              />
              {pwMismatch ? (
                <span id="duress-pw2-error" className={FIELD_ERROR}>
                  {t(`${C}.mismatch`)}
                </span>
              ) : null}
            </div>
            <p className={NOTE}>{t(`${C}.password_note`)}</p>
          </div>
        </div>
      </CardContent>
      <CardFoot
        className={CARD_PAD}
        liveStatus={false}
        status={dirty ? <span>{t(`${C}.unsaved`)}</span> : undefined}
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={discard}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            {s.hash_set ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={() => setClearOpen(true)}>
                {api.busy === "clear" ? <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden /> : null}
                {t(`${C}.remove`)}
              </Button>
            ) : null}
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={api.busy === "save" || api.busy === "set_password"}
              saved={saved}
              blockedReason={blockedReason}
              disabled={busy}
              onClick={() => void onSave()}
            />
          </>
        }
      />

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${C}.remove_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${C}.remove_body`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="action">{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              size="action"
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                void onClear();
              }}
            >
              {t(`${C}.remove`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function reason(t: (k: string) => string, code: string | null): string | undefined {
  if (!code) return undefined;
  return KNOWN_ERRORS.has(code) ? t(`${C}.error.${code}`) : undefined;
}
