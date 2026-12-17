"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckIcon,
  CircleOffIcon,
  Loader2Icon,
  RadarIcon,
  ShieldBanIcon,
  Trash2Icon,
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { useTetherMask } from "@/hooks/use-tether-mask";
import { HONEYPOT_PORTS, useHoneypot, type HoneypotConfig, type HoneypotCount, type HoneypotHit } from "@/hooks/use-honeypot";
import { cn } from "@/lib/utils";

import {
  BODY,
  CARD,
  CONTROL_H,
  HP,
  HP_RECENT,
  HP_TOP,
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

const K = "securityCheck.honeypot";
/** Control rows above the verdict; the skeleton draws the same count. */
const ROWS = 4;
const BAN_AFTER = Array.from({ length: 10 }, (_, i) => i + 1);
const glyph = (c: string) => <CheckIcon size={SEGMENTED.GLYPH} className={c} aria-hidden="true" />;

const sameConfig = (a: HoneypotConfig, b: HoneypotConfig) =>
  a.enabled === b.enabled &&
  a.autoban === b.autoban &&
  a.ban_after === b.ban_after &&
  [...a.ports].sort().join(",") === [...b.ports].sort().join(",");

function hitDetail(h: HoneypotHit): string | null {
  if (h.user || h.pass) return `${h.user ?? ""} / ${h.pass ?? ""}`;
  if (h.path) return h.path;
  return h.banner ?? h.ua;
}

function TopList({ label, rows }: { label: string; rows: HoneypotCount[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-[0.3125rem]">
      <span className={cn(SECTION_LABEL, "px-1")}>{label}</span>
      {rows.slice(0, HP_TOP).map((r) => (
        <div key={r.value} className={HP.TOP_ROW}>
          <span className={HP.TOP_VALUE}>{r.value}</span>
          <span className={HP.TOP_COUNT}>{r.count}</span>
        </div>
      ))}
    </div>
  );
}

export function HoneypotCard() {
  const { t, i18n } = useTranslation("common");
  const api = useHoneypot();
  const mask = useTetherMask();
  const s = api.state;
  const { saved, markSaved } = useSaveFlash();
  const [edits, setEdits] = useState<Partial<HoneypotConfig>>({});
  const [confirmClear, setConfirmClear] = useState(false);

  const header = (
    <CardHeader className={PAD}>
      <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
    </CardHeader>
  );

  if (!s) {
    if (api.isLoading) {
      return (
        <Card className={CARD} aria-busy="true">
          {header}
          <CardContent className={cn(PAD, BODY)}>
            {Array.from({ length: ROWS }).map((_, i) => (
              <div key={i} className={ROW}>
                <Skeleton className="h-5 w-28 rounded-inline" />
                <Skeleton className={cn(CONTROL_H, "w-36 rounded-pill")} />
              </div>
            ))}
          </CardContent>
          <CardFoot
            className={PAD}
            liveStatus={false}
            aria-hidden="true"
            actions={<Skeleton className={cn(CONTROL_H, "w-32 rounded-pill")} />}
          />
        </Card>
      );
    }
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

  const draft: HoneypotConfig = { ...s.config, ...edits };
  const dirty = !sameConfig(draft, s.config);
  const noPorts = draft.enabled && draft.ports.length === 0;
  const busy = api.busy !== null;
  const set = <F extends keyof HoneypotConfig>(f: F, v: HoneypotConfig[F]) => setEdits((e) => ({ ...e, [f]: v }));
  const togglePort = (p: number) =>
    set("ports", draft.ports.includes(p) ? draft.ports.filter((x) => x !== p) : [...draft.ports, p].sort((a, b) => a - b));
  const time = (ts: number) =>
    new Date(ts * 1000).toLocaleString(i18n.language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const hasLog = s.stats.total > 0 || s.recent.length > 0;

  const onSave = async () => {
    const r = await api.save(draft);
    if (!r.ok) {
      toast.error(t(`${K}.toast_save_failed`), { description: r.detail || undefined });
      return;
    }
    markSaved();
    setEdits({});
    toast.success(t(draft.enabled ? `${K}.toast_saved_on` : `${K}.toast_saved_off`));
  };
  const onUnban = async (ip: string) => {
    const r = await api.unban(ip);
    if (r.ok) toast.success(t(`${K}.toast_unbanned`, { ip }));
    else toast.error(t(`${K}.toast_unban_failed`), { description: r.detail || undefined });
  };
  const onClear = async () => {
    const r = await api.clearLog();
    setConfirmClear(false);
    if (r.ok) toast.success(t(`${K}.toast_cleared`));
    else toast.error(t(`${K}.toast_clear_failed`), { description: r.detail || undefined });
  };

  const state = !s.config.enabled ? "off" : s.running ? "listening" : "stopped";

  return (
    <Card className={CARD}>
      {header}
      <CardContent className={cn(PAD, BODY)}>
        <div className={ROW}>
          <span className={ROW_LABEL}>{t(`${K}.enable`)}</span>
          <SegmentedField
            value={draft.enabled ? "on" : "off"}
            onValueChange={(v) => set("enabled", v === "on")}
            options={[
              { value: "off", label: t("state.off") },
              { value: "on", label: t("state.on") },
            ]}
            ariaLabel={t(`${K}.enable`)}
            disabled={busy}
            breakpoint="never"
            glyph={glyph}
          />
        </div>
        <div className={cn(ROW, "flex-wrap")}>
          <span className={ROW_LABEL}>{t(`${K}.ports`)}</span>
          <div className={HP.CHIPS} role="group" aria-label={t(`${K}.ports`)}>
            {HONEYPOT_PORTS.map((p) => {
              const on = draft.ports.includes(p);
              return (
                <Button
                  key={p}
                  type="button"
                  variant="ghost"
                  aria-pressed={on}
                  disabled={busy}
                  onClick={() => togglePort(p)}
                  className={cn(HP.CHIP, on ? HP.CHIP_ON : HP.CHIP_OFF)}
                >
                  {on ? <CheckIcon className="size-3.5" aria-hidden /> : null}
                  {p}
                </Button>
              );
            })}
          </div>
        </div>
        <div className={ROW}>
          <span className={ROW_LABEL}>{t(`${K}.autoban`)}</span>
          <SegmentedField
            value={draft.autoban ? "on" : "off"}
            onValueChange={(v) => set("autoban", v === "on")}
            options={[
              { value: "off", label: t("state.off") },
              { value: "on", label: t("state.on") },
            ]}
            ariaLabel={t(`${K}.autoban`)}
            disabled={busy}
            breakpoint="never"
            glyph={glyph}
          />
        </div>
        <div className={ROW}>
          <span id="hp-ban-after" className={ROW_LABEL}>
            {t(`${K}.ban_after`)}
          </span>
          <Select
            value={String(draft.ban_after)}
            onValueChange={(v) => set("ban_after", Number(v))}
            disabled={busy || !draft.autoban}
          >
            <SelectTrigger aria-labelledby="hp-ban-after" host="container" className={cn(SELECT, "w-[9rem] tabular-nums")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BAN_AFTER.map((n) => (
                <SelectItem key={n} value={String(n)} className="tabular-nums">
                  {t(`${K}.hits`, { count: n })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {noPorts ? <p className="text-destructive-on-surface px-1 text-right text-xs">{t(`${K}.no_ports`)}</p> : null}

        <div className={VERDICT} aria-live="polite">
          {state === "listening" ? (
            <Badge variant="success">
              <RadarIcon className="size-3" aria-hidden />
              {t(`${K}.state.listening`)}
            </Badge>
          ) : state === "stopped" ? (
            <Badge variant="warning">
              <TriangleAlertIcon className="size-3" aria-hidden />
              {t(`${K}.state.stopped`)}
            </Badge>
          ) : (
            <Badge variant="muted">
              <CircleOffIcon className="size-3" aria-hidden />
              {t(`${K}.state.off`)}
            </Badge>
          )}
          <span className={VERDICT_TEXT}>{t(`${K}.scope`)}</span>
        </div>
        {mask.data?.passthrough ? (
          <p className={HP.WARN}>
            <TriangleAlertIcon className="mt-0.5 size-3.5 flex-none" aria-hidden />
            {t(`${K}.passthrough`)}
          </p>
        ) : null}
        {s.running && s.skipped.length > 0 ? (
          <div className={HP.PORTS}>
            {s.skipped.map((k) => (
              <Tag key={k.port} variant="neutral" className="tabular-nums">
                {t(`${K}.skipped.${k.reason}`, { port: k.port })}
              </Tag>
            ))}
          </div>
        ) : null}

        {hasLog ? (
          <>
            <div className={SECTION}>
              <div className={HP.PAIR}>
                <div className={ROW}>
                  <span className={ROW_LABEL}>{t(`${K}.total`)}</span>
                  <span className={ROW_VALUE}>{s.stats.total.toLocaleString(i18n.language)}</span>
                </div>
                <div className={ROW}>
                  <span className={ROW_LABEL}>{t(`${K}.unique`)}</span>
                  <span className={ROW_VALUE}>{s.stats.unique.toLocaleString(i18n.language)}</span>
                </div>
              </div>
              {s.stats.per_port.length > 0 ? (
                <div className={HP.PORTS}>
                  {s.stats.per_port.map((p) => (
                    <Tag key={p.port} variant="neutral" className="tabular-nums">
                      {t(`${K}.port_count`, { port: p.port, count: p.count })}
                    </Tag>
                  ))}
                </div>
              ) : null}
            </div>

            {s.stats.top_users.length > 0 || s.stats.top_passwords.length > 0 || s.stats.top_sources.length > 0 ? (
              <div className={cn(SECTION, "grid gap-3 @lg/card:grid-cols-2")}>
                {s.stats.top_users.length > 0 ? <TopList label={t(`${K}.top_users`)} rows={s.stats.top_users} /> : null}
                {s.stats.top_passwords.length > 0 ? (
                  <TopList label={t(`${K}.top_passwords`)} rows={s.stats.top_passwords} />
                ) : null}
                {s.stats.top_sources.length > 0 ? <TopList label={t(`${K}.top_sources`)} rows={s.stats.top_sources} /> : null}
              </div>
            ) : null}

            {s.recent.length > 0 ? (
              <div className={SECTION}>
                <div className={SECTION_HEAD}>
                  <span className={SECTION_LABEL}>{t(`${K}.recent`)}</span>
                </div>
                <div className={HP.LIST}>
                  {s.recent.slice(0, HP_RECENT).map((h, i) => {
                    const detail = hitDetail(h);
                    return (
                      <div key={`${h.t}:${h.src}:${i}`} className={HP.HIT_ROW}>
                        <span className={HP.HIT_LEFT}>
                          <span className={HP.HIT_TIME}>{time(h.t)}</span>
                          <span className={HP.HIT_SRC}>{h.src}</span>
                        </span>
                        <span className={HP.HIT_RIGHT}>
                          {h.port !== null ? (
                            <Tag variant="neutral" className="tabular-nums">
                              {h.port}
                            </Tag>
                          ) : null}
                          {detail ? <span className={HP.HIT_DETAIL}>{detail}</span> : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className={cn(SECTION)}>
            <p className={HP.EMPTY}>{t(`${K}.empty`)}</p>
          </div>
        )}

        {s.bans.length > 0 ? (
          <div className={SECTION}>
            <div className={SECTION_HEAD}>
              <span className={SECTION_LABEL}>{t(`${K}.bans`, { count: s.bans.length })}</span>
            </div>
            <div className={HP.LIST}>
              {s.bans.map((b) => (
                <div key={b.ip} className={HP.BAN_ROW}>
                  <span className={HP.HIT_LEFT}>
                    <ShieldBanIcon className="text-on-surface-variant size-3.5 flex-none" aria-hidden />
                    <span className={HP.HIT_SRC}>{b.ip}</span>
                    {b.t ? <span className="text-on-surface-variant text-xs tabular-nums">{time(b.t)}</span> : null}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void onUnban(b.ip)}
                  >
                    {api.busy === `unban:${b.ip}` ? (
                      <Loader2Icon className="size-3.5 motion-safe:animate-spin" aria-hidden />
                    ) : null}
                    {t(`${K}.unban`)}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </CardContent>
      <CardFoot
        className={PAD}
        liveStatus={false}
        status={dirty ? <span>{t(`${K}.unsaved`)}</span> : undefined}
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" size="action" disabled={busy} onClick={() => setEdits({})}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="action"
              disabled={busy || !hasLog}
              onClick={() => setConfirmClear(true)}
            >
              <Trash2Icon className="size-4" aria-hidden />
              {t(`${K}.clear`)}
            </Button>
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={api.busy === "save"}
              saved={saved}
              blockedReason={!dirty ? t(`${K}.blocked_clean`) : noPorts ? t(`${K}.no_ports`) : null}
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
            <AlertDialogCancel size="action" disabled={api.busy === "clear_log"}>
              {t("actions.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              size="action"
              variant="destructive"
              disabled={api.busy === "clear_log"}
              onClick={(e) => {
                e.preventDefault();
                void onClear();
              }}
            >
              {api.busy === "clear_log" ? <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden /> : null}
              {t(`${K}.clear`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
