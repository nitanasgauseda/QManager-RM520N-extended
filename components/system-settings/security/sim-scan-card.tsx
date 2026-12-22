"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertCircleIcon, CheckCircle2Icon, ClockIcon, Loader2Icon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useSimScan, type SimFileChange, type SimScan } from "@/hooks/use-sim-scan";
import {
  decodeAccessClasses,
  decodeApns,
  decodeEpdg,
  decodeGroup,
  decodeNetworks,
  decodeServices,
  decodeSmsc,
  diffLists,
} from "@/lib/sim-scan";
import { cn } from "@/lib/utils";

import { BODY, CARD, PAD, ROW_LABEL, SECTION, SECTION_HEAD, SECTION_LABEL, SIM_SCAN as X, VERDICT, VERDICT_TEXT } from "./shapes";

const S = "securityCheck.simScan";
/** Networks drawn before "Show all". */
const FEW = 5;

const formatPlmn = (p: string) => `${p.slice(0, 3)}-${p.slice(3)}`;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className={X.ROW}>
      <dt className={ROW_LABEL}>{label}</dt>
      <dd className={X.VALUE}>{value}</dd>
    </div>
  );
}

function Facts({ d }: { d: SimScan }) {
  const { t } = useTranslation("common");
  const f = d.files;
  const name = (p: string) => (d.names[p] ? `${d.names[p]} (${formatPlmn(p)})` : formatPlmn(p));
  const home = [...new Set([...decodeNetworks(f.ehplmn, false), ...decodeNetworks(f.hplmn, true)].map((n) => n.plmn))];
  const classes = decodeAccessClasses(f.acc);
  const group = [decodeGroup(f.gid1), decodeGroup(f.gid2)].filter(Boolean).join(" / ");
  const minutes = f.hpplmn ? parseInt(f.hpplmn.slice(0, 2), 16) * 6 : null;
  const apns = decodeApns(f.acl);
  // Service 3 of the enabled-services table switches the APN list on.
  const apnOn = decodeServices(f.est).includes(3);
  const epdg = decodeEpdg(f.epdg);
  const none = t(`${S}.none`);
  return (
    <dl className={BODY}>
      <Row label={t(`${S}.home`)} value={home.length > 0 ? home.map(name).join(", ") : none} />
      <Row label={t(`${S}.group`)} value={group || none} />
      {classes.length > 0 ? (
        <Row
          label={t(`${S}.class`)}
          value={t(classes.some((c) => c >= 11) ? `${S}.class_priority` : `${S}.class_ordinary`, { n: classes.join(", ") })}
        />
      ) : null}
      <Row
        label={t(`${S}.apns`)}
        value={apns.length > 0 ? t(apnOn ? `${S}.apns_on` : `${S}.apns_off`, { list: apns.join(", ") }) : t(`${S}.apns_none`)}
      />
      {minutes !== null && minutes < 1530 ? (
        <Row label={t(`${S}.search`)} value={minutes > 0 ? t(`${S}.search_every`, { n: minutes }) : t(`${S}.search_never`)} />
      ) : null}
      {epdg ? <Row label={t(`${S}.epdg`)} value={epdg} /> : null}
      <Row label={t(`${S}.services`)} value={String(decodeServices(f.ust).length)} />
    </dl>
  );
}

function Networks({ d, file }: { d: SimScan; file: "oplmn" | "plmn" }) {
  const { t } = useTranslation("common");
  const [all, setAll] = useState(false);
  const list = decodeNetworks(d.files[file], true);
  if (list.length === 0) return null;
  return (
    <section className={SECTION}>
      <div className={SECTION_HEAD}>
        <h3 className={SECTION_LABEL}>{t(`${S}.files.${file}`)}</h3>
        <span className={SECTION_LABEL}>{list.length}</span>
      </div>
      <ol className={BODY}>
        {(all ? list : list.slice(0, FEW)).map((n) => (
          <li key={n.plmn} className={X.NET}>
            <span className={X.NET_NAME}>{d.names[n.plmn] ?? t(`${S}.unknown_network`)}</span>
            <span className={X.NET_META}>
              {formatPlmn(n.plmn)}
              {n.tech.length > 0 ? ` · ${n.tech.join(" ")}` : ""}
            </span>
          </li>
        ))}
      </ol>
      {list.length > FEW ? (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setAll(!all)}>
          {all ? t(`${S}.show_less`) : t(`${S}.show_all`, { n: list.length })}
        </Button>
      ) : null}
    </section>
  );
}

function ChangeText({ c, names }: { c: SimFileChange; names: Record<string, string> }) {
  const { t } = useTranslation("common");
  if (c.from === undefined || c.to === undefined) return null;
  const { from, to, file } = c;
  const plmn = (h: string, tech: boolean) => decodeNetworks(h, tech).map((n) => names[n.plmn] ?? formatPlmn(n.plmn));
  const lists: [string[], string[]] | null =
    file === "ust" || file === "est"
      ? [decodeServices(from).map(String), decodeServices(to).map(String)]
      : file === "plmn" || file === "oplmn" || file === "hplmn"
        ? [plmn(from, true), plmn(to, true)]
        : file === "ehplmn"
          ? [plmn(from, false), plmn(to, false)]
          : file === "acl"
            ? [decodeApns(from), decodeApns(to)]
            : file === "acc"
              ? [decodeAccessClasses(from).map(String), decodeAccessClasses(to).map(String)]
              : null;
  if (lists) {
    const { added, removed } = diffLists(...lists);
    if (added.length + removed.length === 0) return <p className={X.DETAIL}>{t(`${S}.reordered`)}</p>;
    return (
      <>
        {added.length > 0 ? <p className={X.DETAIL}>{t(`${S}.added`, { list: added.join(", ") })}</p> : null}
        {removed.length > 0 ? <p className={X.DETAIL}>{t(`${S}.removed`, { list: removed.join(", ") })}</p> : null}
      </>
    );
  }
  const show = (h: string) => (file === "smsp" ? decodeSmsc(h) : file === "epdg" ? decodeEpdg(h) : null);
  const [a, b] = [show(from), show(to)];
  return a !== b ? <p className={X.DETAIL}>{t(`${S}.from_to`, { from: a ?? "—", to: b ?? "—" })}</p> : null;
}

function Changes({ d }: { d: SimScan }) {
  const { t, i18n } = useTranslation("common");
  const when = (s: number) => new Date(s * 1000).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  if (d.changes.length === 0) return null;
  return (
    <section className={SECTION}>
      <div className={SECTION_HEAD}>
        <h3 className={SECTION_LABEL}>{t(`${S}.changes`)}</h3>
      </div>
      <ul className={BODY}>
        {d.changes.map((e, i) => (
          <li key={`${e.at}-${i}`} className={X.CHANGE}>
            <time className={X.CHANGE_TIME} dateTime={new Date(e.at * 1000).toISOString()}>
              {when(e.at)}
            </time>
            {e.changes.map((c) => (
              <div key={c.file}>
                <p className={X.CHANGE_FILE}>{t(`${S}.files.${c.file}`)}</p>
                <ChangeText c={c} names={d.names} />
              </div>
            ))}
          </li>
        ))}
      </ul>
      <p className={cn(VERDICT_TEXT, "px-1 pt-1")}>{t(`${S}.changes_note`)}</p>
    </section>
  );
}

export function SimScanCard() {
  const { t, i18n } = useTranslation("common");
  const { data: d, failed, scanning, scan, reload } = useSimScan();
  const day = (s: number) => new Date(s * 1000).toLocaleDateString(i18n.language, { dateStyle: "medium" });

  const onScan = async () => {
    if (await scan()) toast.success(t(`${S}.toast_done`));
    else toast.error(t(`${S}.toast_failed`));
  };

  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className="text-lg leading-tight">{t(`${S}.title`)}</CardTitle>
        <CardDescription className="text-on-surface-variant text-sm">{t(`${S}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={PAD}>
        {d ? (
          <>
            {d.first_at !== null ? (
              <>
                <Facts d={d} />
                <Networks d={d} file="oplmn" />
                <Networks d={d} file="plmn" />
                <Changes d={d} />
              </>
            ) : null}
            <div className={VERDICT}>
              {d.pending ? (
                <Badge variant="warning">
                  <TriangleAlertIcon className="size-3" aria-hidden />
                  {t(`${S}.badge_pending`)}
                </Badge>
              ) : d.first_at === null ? (
                <Badge variant="muted">
                  <ClockIcon className="size-3" aria-hidden />
                  {t(`${S}.badge_waiting`)}
                </Badge>
              ) : d.changes.length > 0 ? (
                <Badge variant="warning">
                  <TriangleAlertIcon className="size-3" aria-hidden />
                  {t(`${S}.badge_changed`)}
                </Badge>
              ) : (
                <Badge variant="success">
                  <CheckCircle2Icon className="size-3" aria-hidden />
                  {t(`${S}.badge_same`)}
                </Badge>
              )}
              <span className={VERDICT_TEXT}>
                {d.pending
                  ? t(`${S}.text_pending`)
                  : d.first_at === null
                    ? t(d.result === "unreadable" ? `${S}.text_unreadable` : `${S}.text_waiting`)
                    : t(`${S}.text_since`, { date: day(d.first_at) })}
              </span>
            </div>
            <div className="pt-3">
              <Button type="button" variant="tonal-neutral" size="sm" disabled={scanning} onClick={() => void onScan()}>
                {scanning ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : <RefreshCwIcon className="size-3.5" aria-hidden />}
                {t(scanning ? `${S}.scanning` : `${S}.scan`)}
              </Button>
            </div>
          </>
        ) : failed ? (
          <div className="flex flex-wrap items-center gap-2" role="alert">
            <Badge variant="destructive">
              <AlertCircleIcon className="size-3" aria-hidden />
              {t(`${S}.load_failed`)}
            </Badge>
            <Button type="button" variant="tonal-neutral" size="sm" onClick={() => void reload()}>
              {t(`${S}.retry`)}
            </Button>
          </div>
        ) : (
          <Loader2Icon className="text-on-surface-variant size-4 animate-spin" aria-hidden />
        )}
      </CardContent>
    </Card>
  );
}
