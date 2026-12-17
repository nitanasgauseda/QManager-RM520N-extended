"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckIcon,
  ClockIcon,
  FileCheckIcon,
  InfoIcon,
  Loader2Icon,
  PackageCheckIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { HintIcon } from "@/components/ui/hint-icon";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import {
  INTEGRITY_GROUPS,
  useIntegrity,
  type IntegrityConfig,
  type IntegrityGroup,
  type IntegrityResult,
  type IntegrityWhat,
} from "@/hooks/use-integrity";
import { cn } from "@/lib/utils";

import {
  BODY,
  CARD,
  CONTROL_H,
  FILE_PATH,
  FILE_ROW,
  FILE_WHAT,
  FILES_PER_GROUP,
  PAD,
  ROW,
  ROW_LABEL,
  ROW_VALUE,
  SECTION,
  SECTION_HEAD,
  SECTION_LABEL,
  SELECT,
  VERDICT,
  VERDICT_TEXT,
} from "./shapes";

const K = "securityCheck.integrity";
/** Receipt rows above the verdict; the skeleton draws the same count. */
const ROWS = 5;
const CONTROL_ROWS = 2;
const HOURS = Array.from({ length: 24 }, (_, h) => h);
export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
const glyph = (c: string) => <CheckIcon size={SEGMENTED.GLYPH} className={c} aria-hidden="true" />;

type Verdict = "unchecked" | "clean" | "entware" | "critical" | "changed";
const VERDICT_BADGE: Record<Verdict, BadgeVariant> = {
  unchecked: "muted",
  clean: "success",
  entware: "info",
  critical: "destructive",
  changed: "warning",
};
const VERDICT_GLYPH: Record<Verdict, typeof ShieldCheckIcon> = {
  unchecked: ClockIcon,
  clean: ShieldCheckIcon,
  entware: InfoIcon,
  critical: ShieldAlertIcon,
  changed: TriangleAlertIcon,
};

type Kind = "added" | "removed" | "changed";
interface Row {
  path: string;
  kind: Kind;
  what: IntegrityWhat[];
}

function verdictOf(last: IntegrityResult | null): Verdict {
  if (!last) return "unchecked";
  const total = last.counts.added + last.counts.removed + last.counts.changed;
  if (total === 0) return "clean";
  const g = last.groups;
  if (g.accounts + g.startup > 0) return "critical";
  if (g.entware === total) return "entware";
  return "changed";
}

function byGroup(last: IntegrityResult): [IntegrityGroup, Row[]][] {
  const m = new Map<IntegrityGroup, Row[]>();
  const push = (kind: Kind) => (e: { path: string; group: IntegrityGroup; what?: IntegrityWhat[] }) =>
    m.set(e.group, [...(m.get(e.group) ?? []), { path: e.path, kind, what: e.what ?? [] }]);
  last.changed.forEach(push("changed"));
  last.added.forEach(push("added"));
  last.removed.forEach(push("removed"));
  return INTEGRITY_GROUPS.filter((g) => m.has(g)).map((g) => [g, m.get(g)!]);
}

export function IntegrityCard() {
  const { t, i18n } = useTranslation("common");
  const api = useIntegrity();
  const { saved, markSaved } = useSaveFlash();
  const [edits, setEdits] = useState<Partial<IntegrityConfig>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);

  const s = api.state;
  const draft: IntegrityConfig = { enabled: false, hour: 3, ...s?.config, ...edits };
  const dirtyCount = s ? Number(draft.enabled !== s.config.enabled) + Number(draft.hour !== s.config.hour) : 0;
  const when = (ts: number) =>
    new Date(ts * 1000).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const list = useMemo(() => new Intl.ListFormat(i18n.language, { type: "conjunction" }), [i18n.language]);
  const last = s?.last ?? null;
  const groups = useMemo(() => (last ? byGroup(last) : []), [last]);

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
        <CardContent className={cn(PAD, BODY)}>
          {Array.from({ length: ROWS }).map((_, i) => (
            <div key={i} className={ROW}>
              <Skeleton className="h-5 w-28 rounded-inline" />
              {/* The first CONTROL_ROWS rows hold a 42px control; the rest a one-line value. */}
              <Skeleton className={cn(i < CONTROL_ROWS ? CONTROL_H : "h-5", "w-32 rounded-pill")} />
            </div>
          ))}
        </CardContent>
        <CardFoot className={PAD} liveStatus={false} aria-hidden="true" actions={<Skeleton className={cn(CONTROL_H, "w-32 rounded-pill")} />} />
      </Card>
    );
  }

  if (!s) {
    return (
      <Card className={CARD}>
        {header}
        <CardContent className={cn(PAD, "flex flex-col items-start gap-3")}>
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

  const verdict = verdictOf(s.last);
  const VGlyph = VERDICT_GLYPH[verdict];
  const total = s.last ? s.last.counts.added + s.last.counts.removed + s.last.counts.changed : 0;
  const busy = api.busy !== null || s.running;

  const onSave = async () => {
    const r = await api.save(draft);
    if (!r.ok) {
      toast.error(t(`${K}.toast_save_failed`));
      return;
    }
    markSaved();
    setEdits({});
    toast.success(t(draft.enabled ? `${K}.toast_saved_on` : `${K}.toast_saved_off`, { time: hourLabel(draft.hour) }));
  };
  const onCheck = async () => {
    const r = await api.check();
    if (r.ok) toast.success(t(`${K}.toast_check_started`));
    else toast.error(t(`${K}.toast_check_failed`));
  };
  const onAccept = async () => {
    const r = await api.accept();
    setConfirmOpen(false);
    if (r.ok) toast.success(t(`${K}.toast_accepted`));
    else toast.error(t(`${K}.toast_accept_failed`));
  };

  const whatText = (row: Row) =>
    row.kind === "changed"
      ? row.what.length > 0
        ? list.format(row.what.map((w) => t(`${K}.what.${w}`)))
        : t(`${K}.kind.changed`)
      : t(`${K}.kind.${row.kind}`);

  return (
    <Card className={CARD}>
      {header}
      <CardContent className={cn(PAD, BODY)}>
        <div className={ROW}>
          <span className={ROW_LABEL}>{t(`${K}.daily`)}</span>
          <SegmentedField
            value={draft.enabled ? "on" : "off"}
            onValueChange={(v) => setEdits((e) => ({ ...e, enabled: v === "on" }))}
            options={[
              { value: "off", label: t("state.off") },
              { value: "on", label: t("state.on") },
            ]}
            ariaLabel={t(`${K}.daily`)}
            disabled={busy}
            breakpoint="never"
            glyph={glyph}
          />
        </div>
        <div className={ROW}>
          <span id="integrity-hour" className={ROW_LABEL}>
            {t(`${K}.hour`)}
          </span>
          <Select
            value={String(draft.hour)}
            onValueChange={(v) => setEdits((e) => ({ ...e, hour: Number(v) }))}
            disabled={busy || !draft.enabled}
          >
            <SelectTrigger aria-labelledby="integrity-hour" host="container" className={cn(SELECT, "tabular-nums")}>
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
        </div>
        <div className={ROW}>
          <span className={ROW_LABEL}>
            {t(`${K}.baseline`)}
            <HintIcon label={t(`${K}.updates_label`)}>{t(`${K}.updates_hint`)}</HintIcon>
          </span>
          <span className={ROW_VALUE}>{s.baseline ? when(s.baseline.at) : t(`${K}.no_baseline`)}</span>
        </div>
        <div className={ROW}>
          <span className={ROW_LABEL}>{t(`${K}.files`)}</span>
          <span className={ROW_VALUE}>{s.baseline ? s.baseline.files.toLocaleString(i18n.language) : "—"}</span>
        </div>
        <div className={ROW}>
          <span className={ROW_LABEL}>{t(`${K}.last_check`)}</span>
          <span className={ROW_VALUE}>{s.last ? when(s.last.checked_at) : "—"}</span>
        </div>

        <div className={VERDICT} aria-live="polite">
          {s.running ? (
            <Badge variant="info">
              <Loader2Icon className="size-3 motion-safe:animate-spin" aria-hidden />
              {s.kind === "baseline"
                ? t(`${K}.running_baseline`)
                : s.progress !== null
                  ? t(`${K}.running_pct`, { pct: s.progress })
                  : t(`${K}.running`)}
            </Badge>
          ) : (
            <Badge variant={VERDICT_BADGE[verdict]}>
              <VGlyph className="size-3" aria-hidden />
              {t(`${K}.verdict.${verdict}`, { count: total })}
            </Badge>
          )}
          {s.last?.qmanager_updated && !s.running ? (
            <Badge variant="info">
              <PackageCheckIcon className="size-3" aria-hidden />
              {t(`${K}.qmanager_updated`)}
            </Badge>
          ) : null}
          {!s.running ? (
            <span className={VERDICT_TEXT}>
              {!s.config.enabled && !s.baseline ? t(`${K}.text.off`) : t(`${K}.text.${verdict}`)}
            </span>
          ) : null}
        </div>

        {groups.length > 0 && !s.running ? (
          <div className={SECTION}>
            <div className={SECTION_HEAD}>
              <span className={SECTION_LABEL}>{t(`${K}.changes_label`, { count: total })}</span>
              <Button type="button" variant="tonal-neutral" size="sm" disabled={busy} onClick={() => setConfirmOpen(true)}>
                <FileCheckIcon className="size-3.5" aria-hidden />
                {t(`${K}.accept`)}
              </Button>
            </div>
            {groups.map(([g, rows]) => (
              <div key={g} className="flex flex-col gap-[0.3125rem] pb-2">
                <div className="flex items-center gap-2 px-1">
                  <Tag variant="neutral">{t(`${K}.group.${g}`)}</Tag>
                  <span className="text-on-surface-variant text-xs tabular-nums">{s.last!.groups[g]}</span>
                </div>
                {rows.slice(0, FILES_PER_GROUP).map((row) => (
                  <div key={`${row.kind}:${row.path}`} className={FILE_ROW}>
                    <span className={FILE_PATH}>{row.path}</span>
                    <span className={FILE_WHAT}>{whatText(row)}</span>
                  </div>
                ))}
                {s.last!.groups[g] > Math.min(rows.length, FILES_PER_GROUP) ? (
                  <span className="text-on-surface-variant px-1 text-xs">
                    {t(`${K}.more`, { count: s.last!.groups[g] - Math.min(rows.length, FILES_PER_GROUP) })}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
      <CardFoot
        className={PAD}
        liveStatus={false}
        status={dirtyCount > 0 ? <span>{t(`${K}.unsaved`, { count: dirtyCount })}</span> : undefined}
        actions={
          <>
            {dirtyCount > 0 ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={() => setEdits({})}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="action" disabled={busy || !s.baseline} onClick={() => void onCheck()}>
              {api.busy === "check" ? (
                <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
              ) : (
                <RefreshCwIcon className="size-4" aria-hidden />
              )}
              {t(`${K}.check_now`)}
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
            <AlertDialogTitle>{t(`${K}.accept_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.accept_body`, { count: total })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="action" disabled={api.busy === "accept"}>
              {t("actions.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              size="action"
              disabled={api.busy === "accept"}
              onClick={(e) => {
                e.preventDefault();
                void onAccept();
              }}
            >
              {api.busy === "accept" ? <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden /> : null}
              {t(`${K}.accept_confirm`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
