"use client";

import * as React from "react";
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
import { Input } from "@/components/ui/input";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { useApnScout, type ApnScoutResult } from "@/hooks/use-apn-scout";
import type { ApnPreset } from "@/lib/apn-presets";
import { cn } from "@/lib/utils";

import { CARD_PAD, CARD_SHELL, CARD_TITLE, SCOUT } from "../shapes";

const K = "core_settings.apn.scout";
const MAX = 8;
const APN_RE = /^[A-Za-z0-9._-]{1,100}$/;
/** Published by the operators for their own SIMs, missing from the preset file. */
const EXTRA: Record<string, string[]> = {
  "24601": ["omnitel"],
  "24602": ["banga"],
  "24603": ["internet.tele2.lt", "mobileinternet.tele2.lt", "static.tele2.lt"],
};

function Result({ r }: { r: ApnScoutResult }) {
  const { t } = useTranslation("cellular");
  const facts = [
    r.ipv4,
    r.ipv6 ? "IPv6" : null,
    r.mtu ? `MTU ${r.mtu}` : null,
    !r.ok && r.reason ? t(`${K}.reason`, { reason: r.reason }) : null,
  ].filter(Boolean);
  return (
    <li className={SCOUT.ROW}>
      <div className={SCOUT.HEAD}>
        <span className={SCOUT.APN}>{r.apn}</span>
        <Badge variant={!r.ok ? "muted" : r.kind === "public" ? "success" : "info"}>
          <MaterialSymbol name={!r.ok ? "block" : r.kind === "public" ? "check_circle" : "info"} size={12} />
          {t(!r.ok ? `${K}.refused` : `${K}.kind.${r.kind ?? "ipv6_only"}`)}
        </Badge>
      </div>
      {facts.length > 0 ? <p className={SCOUT.META}>{facts.join(" · ")}</p> : null}
    </li>
  );
}

export function ApnScoutCard({ presets, imsi, current }: { presets: ApnPreset[] | null; imsi: string | null; current: string | null }) {
  const { t } = useTranslation("cellular");
  const { run, running, post } = useApnScout();
  const [own, setOwn] = React.useState<string[]>([]);
  const [off, setOff] = React.useState<ReadonlySet<string>>(new Set());
  const [text, setText] = React.useState("");
  const [asking, setAsking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const now = (current ?? "").toLowerCase().replace(/\.mnc\d+\.mcc\d+\.gprs$/, "");
  const list = [...new Set([...own, ...(EXTRA[(imsi ?? "").slice(0, 5)] ?? []), ...(presets ?? []).map((p) => p.apn), "internet"])]
    .filter((a) => a.toLowerCase() !== now)
    .slice(0, 16);
  const chosen = list.filter((a) => !off.has(a)).slice(0, MAX);

  const toggle = (a: string) =>
    setOff((s) => {
      const n = new Set(s);
      if (!n.delete(a)) n.add(a);
      return n;
    });
  const add = () => {
    if (!APN_RE.test(text)) return;
    setOwn((o) => [text, ...o.filter((x) => x !== text)]);
    setOff((s) => new Set([...s].filter((x) => x !== text)));
    setText("");
  };
  const send = async (body: Parameters<typeof post>[0]) => {
    setBusy(true);
    const err = await post(body);
    setBusy(false);
    if (err !== null) toast.error(t(`${K}.errors.${err}`, { defaultValue: t(`${K}.errors.failed`) }));
  };

  return (
    <Card className={CARD_SHELL}>
      <CardHeader className={CARD_PAD}>
        <CardTitle className={CARD_TITLE}>{t(`${K}.title`)}</CardTitle>
        <CardDescription>{t(`${K}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(CARD_PAD, "flex flex-col gap-4")}>
        <div className={SCOUT.CHIPS} role="group" aria-label={t(`${K}.choose`)}>
          {list.map((a) => {
            const on = chosen.includes(a);
            return (
              <Button
                key={a}
                type="button"
                variant="ghost"
                aria-pressed={on}
                disabled={running || (!on && chosen.length >= MAX)}
                className={cn(SCOUT.CHIP, on ? SCOUT.CHIP_ON : SCOUT.CHIP_OFF)}
                onClick={() => toggle(a)}
              >
                <span className="truncate">{a}</span>
              </Button>
            );
          })}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input
            host="container"
            value={text}
            onChange={(e) => setText(e.target.value.trim())}
            placeholder={t(`${K}.own_placeholder`)}
            aria-label={t(`${K}.own_placeholder`)}
            aria-invalid={text !== "" && !APN_RE.test(text) ? true : undefined}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={running}
          />
          <Button type="submit" variant="tonal-neutral" size="action" disabled={running || !APN_RE.test(text)}>
            {t(`${K}.add`)}
          </Button>
        </form>

        {run && run.results.length > 0 ? (
          <ul className={SCOUT.LIST}>
            {run.results.map((r) => (
              <Result key={r.apn} r={r} />
            ))}
          </ul>
        ) : null}
        {running ? (
          <p className={SCOUT.TEXT} role="status">
            {run?.current
              ? t(`${K}.trying`, { apn: run.current, n: run.results.length + 1, total: run.apns.length })
              : t(`${K}.starting`)}
          </p>
        ) : run?.state === "error" ? (
          <p className={SCOUT.ERROR} role="alert">
            {t(`${K}.errors.${run.error}`, { defaultValue: t(`${K}.errors.failed`) })}
          </p>
        ) : run?.state === "done" ? (
          <p className={SCOUT.TEXT}>{t(run.results.some((r) => r.kind === "public") ? `${K}.found` : `${K}.not_found`)}</p>
        ) : null}

        <div className="flex justify-end">
          {running ? (
            <Button type="button" variant="tonal-neutral" size="action" disabled={busy} onClick={() => void send({ action: "stop" })}>
              {t(`${K}.stop`)}
            </Button>
          ) : (
            <Button type="button" size="action" disabled={busy || chosen.length === 0} onClick={() => setAsking(true)}>
              {t(`${K}.start`, { n: chosen.length })}
            </Button>
          )}
        </div>
      </CardContent>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${K}.ask_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.ask_text`, { list: chosen.join(", ") })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("actions.cancel", { ns: "common" })}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void send({ action: "start", apns: chosen })}>{t(`${K}.ask_go`)}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
