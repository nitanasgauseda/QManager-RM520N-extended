"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  DatabaseBackupIcon,
  DownloadIcon,
  InfoIcon,
  Loader2Icon,
  ShieldAlertIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XCircleIcon,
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
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useEfsBackup, type EfsArchive } from "@/hooks/use-efs-backup";
import { cn } from "@/lib/utils";

import { EFS, EFS_PARTITION_ROWS, EFS_RECEIPT_ROWS } from "./shapes";

const K = "backup.efs";
const KNOWN_ERRORS = new Set(["no_space", "busy", "no_mtd", "space_unknown", "read_failed", "pack_failed", "efs2_failed", "save_incomplete"]);
const UNITS = ["B", "KB", "MB", "GB"] as const;

/** A unit suffix needs no translator; the figure follows the reader's locale. */
function bytes(n: number | null, lang: string): string {
  if (n === null || n < 0) return "—";
  let v = n;
  let u = 0;
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v.toLocaleString(lang, { maximumFractionDigits: u === 0 || v >= 100 ? 0 : 1 })} ${UNITS[u]}`;
}

export function EfsBackupCard() {
  const { t, i18n } = useTranslation("common");
  const api = useEfsBackup();
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Default on: the copy that matters is the one on this device, so the modem's space is freed.
  const [removeAfter, setRemoveAfter] = useState(true);
  const [saving, setSaving] = useState(false);

  const saveRef = useRef<() => Promise<void>>(async () => {});
  const errText = (code: string | null) => t(`${K}.errors.${code && KNOWN_ERRORS.has(code) ? code : "failed"}`);
  // Read through a ref so a language switch (new `t`) never re-announces a finished run.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Hands the archive to this device (the browser's own save dialog: phone or computer, wherever
  // QManager is open), then, if asked, deletes the modem's copy so it stops using space.
  const onSave = async () => {
    const arch = api.state?.archive;
    if (!arch || saving) return;
    setSaving(true);
    const got = await api.download();
    if (!got.ok) {
      toast.error(t(`${K}.toast_save_failed`), { description: errText(got.error) });
      setSaving(false);
      return;
    }
    const url = URL.createObjectURL(got.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = arch.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (!removeAfter) {
      toast.success(t(`${K}.toast_saved`));
    } else {
      const del = await api.remove();
      if (del.ok) toast.success(t(`${K}.toast_saved_removed`));
      else toast.error(t(`${K}.toast_saved_not_removed`), { description: errText(del.error) });
    }
    setSaving(false);
  };
  useEffect(() => {
    saveRef.current = onSave;
  });

  // A job this page started has settled; the hook arms only on create(), and the id is per run.
  const outcome = api.outcome;
  useEffect(() => {
    if (!outcome) return;
    const tt = tRef.current;
    const code = outcome.error && KNOWN_ERRORS.has(outcome.error) ? outcome.error : "failed";
    if (outcome.result === "ok") {
      // The click on the toast's action is the user gesture the browser needs to open its save dialog.
      toast.success(tt(`${K}.toast_created`), {
        id: outcome.id,
        action: { label: tt(`${K}.save_here`), onClick: () => void saveRef.current() },
      });
    }
    else if (outcome.result === "partial") toast.error(tt(`${K}.toast_partial`), { id: outcome.id });
    else toast.error(tt(`${K}.toast_create_failed`), { id: outcome.id, description: tt(`${K}.errors.${code}`) });
  }, [outcome]);

  const header = (
    <CardHeader className={EFS.PAD}>
      <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
    </CardHeader>
  );

  const notes = (
    <div className="flex flex-col gap-1.5 pb-2">
      <p className={EFS.WARN}>
        <ShieldAlertIcon className={EFS.NOTE_ICON} aria-hidden />
        <span>{t(`${K}.warn_imei`)}</span>
      </p>
      <p className={EFS.NOTE}>
        <InfoIcon className={EFS.NOTE_ICON} aria-hidden />
        <span>{t(`${K}.note_restore`)}</span>
      </p>
      <p className={EFS.NOTE}>
        <InfoIcon className={EFS.NOTE_ICON} aria-hidden />
        <span>{t(`${K}.note_no_efs2`)}</span>
      </p>
    </div>
  );

  if (api.isLoading && !api.state) {
    return (
      <Card className={EFS.CARD} aria-busy="true">
        {header}
        <CardContent className={cn(EFS.PAD, EFS.BODY)}>
          <div className={EFS.COL}>
            {notes}
            {Array.from({ length: EFS_RECEIPT_ROWS }).map((_, i) => (
              <div key={i} className={EFS.ROW}>
                <Skeleton className="h-5 w-24 rounded-inline" />
                <Skeleton className="h-5 w-28 rounded-inline" />
              </div>
            ))}
          </div>
          <div className={EFS.COL}>
            {Array.from({ length: EFS_PARTITION_ROWS }).map((_, i) => (
              <div key={i} className={EFS.PART_ROW}>
                <Skeleton className="h-4 w-20 rounded-inline" />
                <Skeleton className="h-6 w-24 rounded-pill" />
              </div>
            ))}
          </div>
        </CardContent>
        <CardFoot
          className={EFS.PAD}
          liveStatus={false}
          aria-hidden="true"
          actions={<Skeleton className="h-10 w-36 rounded-pill" />}
        />
      </Card>
    );
  }

  const s = api.state;
  if (!s) {
    return (
      <Card className={EFS.CARD}>
        {header}
        <CardContent className={cn(EFS.PAD, "flex flex-col items-start gap-3")}>
          <Badge variant="destructive">
            <AlertCircleIcon className="size-3" aria-hidden />
            {t(`${K}.load_failed`)}
          </Badge>
          <Button type="button" variant="tonal-neutral" size="action" onClick={() => void api.refresh()}>
            {t(`${K}.retry`)}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const busy = api.busy !== null || s.running;
  const a: EfsArchive | null = s.archive;
  const failedParts = a ? a.partitions.filter((p) => p.error).length : 0;
  const when = (ts: number) =>
    new Date(ts * 1000).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });

  const onCreate = async () => {
    const r = await api.create();
    // Success is announced when the job settles; only a refused start toasts here.
    if (!r.ok) {
      // For no_space the CGI detail is "<needed MB>/<free MB>".
      const m = r.error === "no_space" ? /^(\d+)\/(\d+)$/.exec(r.detail ?? "") : null;
      const description = m
        ? `${errText(r.error)} ${t(`${K}.no_space_detail`, { need: m[1], free: m[2] })}`
        : errText(r.error);
      toast.error(t(`${K}.toast_create_failed`), { description });
    }
  };
  const onDelete = async () => {
    const r = await api.remove();
    setConfirmOpen(false);
    if (r.ok) toast.success(t(`${K}.toast_deleted`));
    else toast.error(t(`${K}.toast_delete_failed`));
  };

  const stateLine = s.running ? (
    <div className={EFS.PROGRESS} aria-live="polite">
      <Badge variant="info" className="self-start">
        <Loader2Icon className="size-3 motion-safe:animate-spin" aria-hidden />
        {!s.progress
          ? t(`${K}.running_start`)
          : s.progress.phase === "pack"
            ? t(`${K}.running_pack`)
            : s.progress.step === 0
              ? t(`${K}.running_start`)
              : t(`${K}.running`, { name: s.progress.name, step: s.progress.step, total: s.progress.total })}
      </Badge>
      <Progress
        value={s.progress ? (s.progress.step / s.progress.total) * 100 : 0}
        aria-label={t(`${K}.progress_label`)}
      />
    </div>
  ) : s.lastError || a ? (
    <div className={EFS.STATE}>
      {s.lastError ? (
        <>
          <Badge variant="destructive">
            <XCircleIcon className="size-3" aria-hidden />
            {t(`${K}.last_failed`)}
          </Badge>
          <span className="text-on-surface-variant text-sm text-pretty">{errText(s.lastError)}</span>
        </>
      ) : null}
      {!a ? null : a.result === "partial" ? (
        <Badge variant="warning">
          <TriangleAlertIcon className="size-3" aria-hidden />
          {t(`${K}.verdict_no_efs2`)}
        </Badge>
      ) : failedParts > 0 ? (
        <Badge variant="warning">
          <TriangleAlertIcon className="size-3" aria-hidden />
          {t(`${K}.verdict_partial`, { count: failedParts })}
        </Badge>
      ) : (
        <Badge variant="success">
          <CheckCircle2Icon className="size-3" aria-hidden />
          {t(`${K}.verdict_ok`)}
        </Badge>
      )}
    </div>
  ) : null;

  return (
    <Card className={EFS.CARD}>
      {header}
      <CardContent className={cn(EFS.PAD, EFS.BODY)}>
        <div className={EFS.COL}>
          {notes}
          {stateLine}
          {a ? (
            <>
              <div className={EFS.ROW}>
                <Label htmlFor="efs-remove-after" className={cn(EFS.ROW_LABEL, "min-w-0 shrink whitespace-normal")}>
                  {t(`${K}.remove_after`)}
                </Label>
                <Checkbox
                  id="efs-remove-after"
                  checked={removeAfter}
                  onCheckedChange={(v) => setRemoveAfter(v === true)}
                  aria-describedby="efs-remove-after-hint"
                />
              </div>
              <p id="efs-remove-after-hint" className={EFS.NOTE}>
                <InfoIcon className={EFS.NOTE_ICON} aria-hidden />
                <span>{t(`${K}.remove_after_hint`)}</span>
              </p>
              <div className={EFS.ROW}>
                <span className={EFS.ROW_LABEL}>{t(`${K}.created`)}</span>
                <span className={EFS.ROW_VALUE}>{a.created !== null ? when(a.created) : "—"}</span>
              </div>
              <div className={EFS.ROW}>
                <span className={EFS.ROW_LABEL}>{t(`${K}.size`)}</span>
                <span className={EFS.ROW_VALUE}>{bytes(a.size, i18n.language)}</span>
              </div>
              <div className={EFS.ROW}>
                <span className={EFS.ROW_LABEL}>{t(`${K}.partitions`)}</span>
                <span className={EFS.ROW_VALUE}>
                  {a.partitions.length > 0 ? a.partitions.length.toLocaleString(i18n.language) : "—"}
                </span>
              </div>
            </>
          ) : !s.running ? (
            <div className={EFS.EMPTY}>{t(`${K}.empty`)}</div>
          ) : null}
        </div>

        {a && a.partitions.length > 0 ? (
          <div className={EFS.COL}>
            {a.partitions.map((p) => (
              <div key={p.name} className={EFS.PART_ROW}>
                <span className={EFS.PART_NAME}>{p.name}</span>
                <span className={EFS.PART_RIGHT}>
                  <span className={EFS.PART_SIZE}>{bytes(p.bytes ?? p.size, i18n.language)}</span>
                  {p.error ? (
                    <Badge variant="destructive">
                      <XCircleIcon className="size-3" aria-hidden />
                      {t(`${K}.part_error`)}
                    </Badge>
                  ) : (
                    <Badge variant="success">
                      <CheckCircle2Icon className="size-3" aria-hidden />
                      {t(`${K}.part_ok`)}
                    </Badge>
                  )}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
      <CardFoot
        className={EFS.PAD}
        liveStatus={false}
        actions={
          <>
            {a ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={() => setConfirmOpen(true)}>
                <Trash2Icon className="size-4" aria-hidden />
                {t(`${K}.delete`)}
              </Button>
            ) : null}
            {a && !s.running ? (
              <Button type="button" variant="tonal-neutral" size="action" disabled={busy || saving} onClick={() => void onSave()}>
                {saving ? (
                  <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
                ) : (
                  <DownloadIcon className="size-4" aria-hidden />
                )}
                {t(`${K}.save_here`)}
              </Button>
            ) : null}
            <Button type="button" size="action" disabled={busy} onClick={() => void onCreate()}>
              {busy && api.busy !== "delete" ? (
                <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
              ) : (
                <DatabaseBackupIcon className="size-4" aria-hidden />
              )}
              {t(`${K}.create`)}
            </Button>
          </>
        }
      />

      <AlertDialog open={confirmOpen} onOpenChange={(o) => api.busy !== "delete" && setConfirmOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${K}.confirm_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.confirm_body`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="action" disabled={api.busy === "delete"}>
              {t("actions.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="action"
              disabled={api.busy === "delete"}
              onClick={(e) => {
                e.preventDefault();
                void onDelete();
              }}
            >
              {api.busy === "delete" ? <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden /> : null}
              {t(`${K}.confirm_delete`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
