"use client";

import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertCircleIcon, CheckCircle2Icon, CheckIcon, InfoIcon, Loader2Icon, RadarIcon, SaveIcon, TriangleAlertIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SEGMENTED, SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useCgnat, type CgnatConfig, type CgnatHold, type CgnatState, type CgnatTest } from "@/hooks/use-cgnat";
import { cn } from "@/lib/utils";

import { CARD_DESC, CARD_PAD, CARD_SHELL, CARD_TITLE, CONTROL_FILL, NOTICE, ROW, ROW_GROUP } from "../shapes";
import { FACT_TEXT, FIELD_ERROR, HOLE, RECEIPT, SKELETON } from "./shapes";

const K = "remote_access.cgnat";

const glyph = (className: string) => <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />;

const VERDICT = {
  public: ["success", CheckCircle2Icon],
  maybe: ["info", InfoIcon],
  unlikely: ["warning", TriangleAlertIcon],
  no: ["destructive", AlertCircleIcon],
} as const;

const HOLD = {
  open: ["success", CheckCircle2Icon],
  starting: ["info", Loader2Icon],
  unverified: ["info", InfoIcon],
  closed: ["warning", TriangleAlertIcon],
  retrying: ["warning", TriangleAlertIcon],
  impossible: ["destructive", AlertCircleIcon],
} as const;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className={HOLE.ROW}>
      <span className={RECEIPT.LABEL}>{label}</span>
      <span className={HOLE.VALUE}>{value}</span>
    </div>
  );
}

function TestResult({ r }: { r: CgnatTest }) {
  const { t } = useTranslation("system-settings");
  if (r.state !== "done" || r.verdict === "") {
    return r.state === "error" ? (
      <p className={FIELD_ERROR} role="alert">
        {t(`${K}.test_failed`)}
      </p>
    ) : null;
  }
  const [variant, Icon] = VERDICT[r.verdict];
  const life =
    r.lifetime_limit_s === 0
      ? t(`${K}.unknown`)
      : r.lifetime_s === 0
        ? t(`${K}.life_short`, { n: 20 })
        : r.lifetime_s >= r.lifetime_limit_s
          ? t(`${K}.life_long`, { n: r.lifetime_s })
          : t(`${K}.life_about`, { n: r.lifetime_s });
  return (
    <div className={RECEIPT.STACK}>
      <div className="flex flex-col items-start gap-1.5 pb-2">
        <Badge variant={variant}>
          <Icon className="size-3" aria-hidden />
          {t(`${K}.verdict.${r.verdict}`)}
        </Badge>
        <p className={FACT_TEXT}>{t(`${K}.verdict_text.${r.verdict}`)}</p>
      </div>
      <Row label={t(`${K}.public_ip`)} value={r.public_ip} />
      {r.verdict !== "public" ? (
        <>
          <Row label={t(`${K}.mapping`, { proto: "TCP" })} value={t(`${K}.mappings.${r.mapping_tcp}`)} />
          <Row label={t(`${K}.mapping`, { proto: "UDP" })} value={t(`${K}.mappings.${r.mapping_udp}`)} />
          <Row label={t(`${K}.filtering`)} value={t(`${K}.filterings.${r.filtering}`)} />
          <Row label={t(`${K}.lifetime`)} value={life} />
        </>
      ) : null}
    </div>
  );
}

function HoldStatus({ h, passthrough, proto }: { h: CgnatHold; passthrough: boolean; proto: "tcp" | "udp" }) {
  const { t } = useTranslation("system-settings");
  const [variant, Icon] = HOLD[h.state];
  const text = h.state === "closed" && passthrough ? "closed_router" : h.state === "unverified" && proto === "udp" ? "unverified_udp" : h.state;
  return (
    <div className={RECEIPT.STACK}>
      <div className="flex flex-col items-start gap-1.5 pb-2">
        <Badge variant={variant}>
          <Icon className={cn("size-3", h.state === "starting" && "motion-safe:animate-spin")} aria-hidden />
          {t(`${K}.hold.${h.state}`)}
        </Badge>
        <p className={FACT_TEXT}>{t(`${K}.hold_text.${text}`)}</p>
      </div>
      {h.public ? <Row label={t(`${K}.address`)} value={h.public} /> : null}
      {!passthrough && h.accepted > 0 ? <Row label={t(`${K}.accepted`)} value={String(h.accepted)} /> : null}
    </div>
  );
}

const portOf = (s: string, min: number) => (/^\d{1,5}$/.test(s) && +s >= min && +s <= 65535 ? +s : null);
const PRIVATE = /^(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})$/;

function HoldForm({ s, post }: { s: CgnatState; post: ReturnType<typeof useCgnat>["post"] }) {
  const { t } = useTranslation("system-settings");
  const c = s.config;
  const [enabled, setEnabled] = React.useState(c.enabled);
  const [proto, setProto] = React.useState(c.proto);
  const [port, setPort] = React.useState(String(c.port));
  const [ip, setIp] = React.useState(c.target_ip);
  const [tport, setTport] = React.useState(c.target_port === null ? "" : String(c.target_port));
  const [saving, setSaving] = React.useState(false);

  const portN = portOf(port, 1024);
  const tportN = portOf(tport, 1);
  const ipOk = PRIVATE.test(ip) && ip.split(".").every((o) => +o <= 255);
  const targetOk = s.passthrough || !enabled || (ipOk && tportN !== null);
  const next: CgnatConfig = {
    enabled,
    proto: s.passthrough ? proto : "tcp",
    port: portN ?? c.port,
    target_ip: ipOk ? ip : "",
    target_port: tportN,
  };
  const dirty = (Object.keys(next) as (keyof CgnatConfig)[]).some((k) => next[k] !== c[k]);

  const onSave = async () => {
    setSaving(true);
    const err = await post({ action: "save", ...next });
    setSaving(false);
    if (err === null) toast.success(t(next.enabled ? `${K}.toast_on` : `${K}.toast_off`));
    else toast.error(t(`${K}.toast_save_failed`), { description: t(`${K}.errors.${err}`, { defaultValue: t(`${K}.errors.failed`) }) });
  };

  const field = (id: string, label: string, hint: string | null, value: string, set: (v: string) => void, bad: boolean, numeric = true) => (
    <div className={ROW.RAIL_ROOT}>
      <label htmlFor={id} className={ROW.LABEL}>
        {label}
      </label>
      <Input
        id={id}
        host="container"
        inputMode={numeric ? "numeric" : "decimal"}
        autoComplete="off"
        value={value}
        onChange={(e) => set(e.target.value.trim())}
        disabled={saving}
        aria-invalid={bad || undefined}
      />
      {hint ? <span className={ROW.CONSEQUENCE}>{hint}</span> : null}
    </div>
  );

  return (
    <>
      <div className={ROW_GROUP}>
        <div className={ROW.ROOT}>
          <div className={ROW.TEXT}>
            <span className={ROW.LABEL}>{t(`${K}.keep_label`)}</span>
            <span className={ROW.CONSEQUENCE}>{t(`${K}.keep_consequence`)}</span>
          </div>
          <div className={ROW.CONTROL}>
            <SegmentedField
              value={enabled ? "on" : "off"}
              onValueChange={(v) => setEnabled(v === "on")}
              options={[
                { value: "on", label: t("remote_access.ddns.on") },
                { value: "off", label: t("remote_access.ddns.off") },
              ]}
              ariaLabel={t(`${K}.keep_label`)}
              breakpoint="never"
              disabled={saving}
              glyph={glyph}
            />
          </div>
        </div>
        {enabled ? (
          <>
            {s.passthrough ? (
              <div className={ROW.ROOT}>
                <div className={ROW.TEXT}>
                  <span className={ROW.LABEL}>{t(`${K}.proto_label`)}</span>
                </div>
                <div className={cn(ROW.CONTROL, CONTROL_FILL)}>
                  <SegmentedField
                    value={proto}
                    onValueChange={setProto}
                    options={[
                      { value: "tcp", label: "TCP" },
                      { value: "udp", label: "UDP" },
                    ]}
                    ariaLabel={t(`${K}.proto_label`)}
                    disabled={saving}
                    glyph={glyph}
                  />
                </div>
              </div>
            ) : null}
            {field("cgnat-port", t(`${K}.port_label`), t(s.passthrough ? `${K}.port_hint_router` : `${K}.port_hint`), port, setPort, portN === null)}
            {s.passthrough ? null : (
              <>
                {field("cgnat-ip", t(`${K}.target_ip`), null, ip, setIp, ip !== "" && !ipOk, false)}
                {field("cgnat-tport", t(`${K}.target_port`), null, tport, setTport, tport !== "" && tportN === null)}
              </>
            )}
          </>
        ) : null}
      </div>
      {enabled ? (
        <div className={cn(NOTICE.BOX, NOTICE.STALE)}>
          <TriangleAlertIcon className={NOTICE.GLYPH} aria-hidden />
          <p className={NOTICE.TEXT}>{t(`${K}.risk`)}</p>
        </div>
      ) : null}
      <div className="flex justify-end">
        <Button type="button" size="action" disabled={!dirty || saving || portN === null || !targetOk} onClick={() => void onSave()}>
          {saving ? <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden /> : <SaveIcon className="size-4" aria-hidden />}
          {t(`${K}.save`)}
        </Button>
      </div>
    </>
  );
}

export function CgnatCard() {
  const { t } = useTranslation("system-settings");
  const { state: s, failed, post, reload } = useCgnat();
  const [starting, setStarting] = React.useState(false);

  const onTest = async () => {
    setStarting(true);
    const err = await post({ action: s?.testing ? "stop_test" : "test" });
    setStarting(false);
    if (err !== null) toast.error(t(`${K}.test_failed`));
  };

  return (
    <Card className={CARD_SHELL}>
      <CardHeader className={CARD_PAD}>
        <CardTitle className={CARD_TITLE}>{t(`${K}.title`)}</CardTitle>
        <CardDescription className={CARD_DESC}>{t(`${K}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(CARD_PAD, "flex flex-col gap-5")}>
        {!s ? (
          failed ? (
            <div className="flex flex-col items-start gap-3" role="alert">
              <Badge variant="destructive">
                <AlertCircleIcon className="size-3" aria-hidden />
                {t("remote_access.load_failed")}
              </Badge>
              <Button type="button" variant="tonal-neutral" size="action" onClick={() => void reload()}>
                {t("remote_access.retry")}
              </Button>
            </div>
          ) : (
            <Skeleton className={SKELETON.GROUP} aria-hidden />
          )
        ) : !s.available ? (
          <p className={FACT_TEXT}>{t(`${K}.missing`)}</p>
        ) : (
          <>
            {s.testing ? (
              <p className={cn(FACT_TEXT, "flex items-center gap-2")} role="status">
                <Loader2Icon className="size-4 flex-none motion-safe:animate-spin" aria-hidden />
                {t(`${K}.step.${s.test?.step || "udp"}`)}
              </p>
            ) : s.test ? (
              <TestResult r={s.test} />
            ) : null}
            <Button type="button" variant="tonal-neutral" size="action" className="self-start" disabled={starting} onClick={() => void onTest()}>
              <RadarIcon className="size-4" aria-hidden />
              {t(s.testing ? `${K}.stop` : s.test ? `${K}.test_again` : `${K}.test`)}
            </Button>
            {s.config.enabled ? (
              s.hold ? (
                <HoldStatus h={s.hold} passthrough={s.passthrough} proto={s.config.proto} />
              ) : (
                <p className={FACT_TEXT}>{t(`${K}.waiting`)}</p>
              )
            ) : null}
            {/* A public address needs no hole. */}
            {s.test?.verdict === "public" && !s.config.enabled ? null : <HoldForm key={JSON.stringify(s.config)} s={s} post={post} />}
          </>
        )}
      </CardContent>
    </Card>
  );
}
