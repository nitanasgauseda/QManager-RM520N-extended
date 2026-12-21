"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckIcon,
  CircleMinusIcon,
  InfoIcon,
  PlusIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { HintIcon } from "@/components/ui/hint-icon";
import { Input } from "@/components/ui/input";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useTetherMask } from "@/hooks/use-tether-mask";
import { TR069_MAX_PORTS, useTr069Block } from "@/hooks/use-tr069-block";
import { cn } from "@/lib/utils";

import { BODY, CARD, CONTROL_H, PAD, ROW_LABEL, VERDICT, VERDICT_TEXT } from "./shapes";

const K = "securityCheck.tr069";
const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-field bg-surface-container px-4 py-[0.6875rem] @sm/card:rounded-pill";
const ROWS = 3;
const glyph = (c: string) => <CheckIcon size={SEGMENTED.GLYPH} className={c} aria-hidden="true" />;
const sortedKey = (ports: number[]) => [...ports].sort((a, b) => a - b).join(",");

export function Tr069BlockCard() {
  const { t } = useTranslation("common");
  const api = useTr069Block();
  const mask = useTetherMask();
  const { saved, markSaved } = useSaveFlash();
  const d = api.data;

  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [ports, setPorts] = useState<number[] | null>(null);
  const [draftPort, setDraftPort] = useState("");

  // Re-seed the draft from the loaded state (render-phase), keeping any pending edit.
  const savedKey = d ? `${d.enabled}/${sortedKey(d.ports)}` : "";
  const [prevKey, setPrevKey] = useState(savedKey);
  if (savedKey !== prevKey) {
    setPrevKey(savedKey);
    setEnabled(null);
    setPorts(null);
    setDraftPort("");
  }

  const draftEnabled = enabled ?? d?.enabled ?? false;
  const draftPorts = ports ?? d?.ports ?? [];
  const dirty = Boolean(d) && (draftEnabled !== d!.enabled || sortedKey(draftPorts) !== sortedKey(d!.ports));

  const portNum = Number(draftPort);
  const portValid = /^\d{1,5}$/.test(draftPort) && portNum >= 1 && portNum <= 65535;
  const portDup = portValid && draftPorts.includes(portNum);
  const canAdd = portValid && !portDup && draftPorts.length < TR069_MAX_PORTS;
  const portError = draftPort !== "" && (!portValid || portDup);

  const passthrough = mask.data?.passthrough === true;
  const total = d ? d.live.inHits + d.live.outHits : 0;

  const header = (
    <CardHeader className={PAD}>
      <CardTitle className="text-lg leading-tight">{t(`${K}.title`)}</CardTitle>
      <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.description`)}</CardDescription>
    </CardHeader>
  );

  const addPort = () => {
    if (!canAdd) return;
    setPorts([...draftPorts, portNum]);
    setDraftPort("");
  };
  const removePort = (p: number) => setPorts(draftPorts.filter((x) => x !== p));
  const discard = () => {
    setEnabled(null);
    setPorts(null);
    setDraftPort("");
  };

  const onSave = async () => {
    const res = await api.save(draftEnabled, draftPorts);
    if (res.ok) {
      markSaved();
      discard();
      toast.success(t(draftEnabled ? `${K}.toast_saved_on` : `${K}.toast_saved_off`));
    } else {
      toast.error(t(`${K}.toast_save_failed`), { description: res.detail || undefined });
    }
  };

  // The CGI reads an empty list as "keep the stored ports", so it must not be sent.
  const noPorts = draftEnabled && draftPorts.length === 0;
  const supportsPorts = useMemo(() => draftPorts.length < TR069_MAX_PORTS, [draftPorts.length]);

  if (api.isLoading && !d) {
    return (
      <Card className={CARD} aria-busy="true">
        {header}
        <CardContent className={cn(PAD, BODY)}>
          {Array.from({ length: ROWS }).map((_, i) => (
            <div key={i} className={ROW}>
              <Skeleton className="h-5 w-28 rounded-inline" />
              <Skeleton className={cn(i === 0 ? CONTROL_H : "h-5", "w-32 rounded-pill")} />
            </div>
          ))}
        </CardContent>
        <CardFoot className={PAD} liveStatus={false} aria-hidden="true" actions={<Skeleton className={cn(CONTROL_H, "w-32 rounded-pill")} />} />
      </Card>
    );
  }

  if (!d) {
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

  return (
    <Card className={CARD}>
      {header}
      <CardContent className={cn(PAD, BODY)}>
        <div className={ROW}>
          <span className={ROW_LABEL}>
            {t(`${K}.block`)}
            <HintIcon label={t(`${K}.what_label`)}>{t(`${K}.what_hint`)}</HintIcon>
          </span>
          <SegmentedField
            value={draftEnabled ? "on" : "off"}
            onValueChange={(v) => setEnabled(v === "on")}
            options={[
              { value: "off", label: t("state.off") },
              { value: "on", label: t("state.on") },
            ]}
            ariaLabel={t(`${K}.block`)}
            breakpoint="never"
            disabled={api.isSaving}
            glyph={glyph}
          />
        </div>

        <div className="flex flex-col gap-2 rounded-card bg-surface-container px-4 py-3">
          <span className={ROW_LABEL}>{t(`${K}.ports_label`)}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {draftPorts.length === 0 ? (
              <span className="text-on-surface-variant text-[0.8125rem]">{t(`${K}.ports_empty`)}</span>
            ) : (
              draftPorts
                .slice()
                .sort((a, b) => a - b)
                .map((p) => (
                  <span
                    key={p}
                    className="bg-surface flex h-8 items-center gap-1 rounded-pill pl-3 pr-1.5 text-[0.8125rem] font-semibold tabular-nums"
                  >
                    {p}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t(`${K}.remove_port`, { port: p })}
                      disabled={api.isSaving}
                      onClick={() => removePort(p)}
                    >
                      <XIcon className="size-3.5" aria-hidden />
                    </Button>
                  </span>
                ))
            )}
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="7547"
                value={draftPort}
                disabled={api.isSaving || !supportsPorts}
                aria-invalid={portError}
                aria-label={t(`${K}.add_port`)}
                className="bg-surface h-9 w-28 text-sm tabular-nums aria-invalid:ring-[3px] aria-invalid:ring-destructive/50"
                onChange={(e) => setDraftPort(e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addPort();
                  }
                }}
              />
              <Button type="button" variant="tonal-neutral" size="sm" disabled={!canAdd || api.isSaving} onClick={addPort}>
                <PlusIcon className="size-3.5" aria-hidden />
                {t(`${K}.add`)}
              </Button>
            </div>
            {portError ? (
              <span className="text-destructive-on-surface text-xs">
                {portDup ? t(`${K}.port_dup`) : t(`${K}.port_invalid`)}
              </span>
            ) : draftPorts.length >= TR069_MAX_PORTS ? (
              <span className="text-on-surface-variant text-xs">{t(`${K}.ports_max`, { count: TR069_MAX_PORTS })}</span>
            ) : null}
          </div>
        </div>

        <div className={VERDICT} aria-live="polite">
          {passthrough ? (
            <>
              <Badge variant="info">
                <InfoIcon className="size-3" aria-hidden />
                {t(`${K}.passthrough_label`)}
              </Badge>
              <span className={VERDICT_TEXT}>{t(`${K}.passthrough_text`)}</span>
            </>
          ) : d.enabled && d.live.rulesPresent ? (
            total > 0 ? (
              <>
                <Badge variant="success">
                  <ShieldCheckIcon className="size-3" aria-hidden />
                  {t(`${K}.on`)}
                </Badge>
                <span className={VERDICT_TEXT}>{t(`${K}.blocked_count`, { count: total })}</span>
              </>
            ) : (
              <>
                <Badge variant="success">
                  <ShieldCheckIcon className="size-3" aria-hidden />
                  {t(`${K}.on`)}
                </Badge>
                <span className={VERDICT_TEXT}>{t(`${K}.none_seen`)}</span>
              </>
            )
          ) : (
            <>
              <Badge variant="muted">
                <CircleMinusIcon className="size-3" aria-hidden />
                {t(`${K}.off`)}
              </Badge>
              <span className={VERDICT_TEXT}>{t(`${K}.off_text`)}</span>
            </>
          )}
          {!d.supported.v6 ? <span className={VERDICT_TEXT}>{t(`${K}.no_v6`)}</span> : null}
        </div>

        {d.clientRunning ? (
          <div className="flex items-start gap-2 px-1 pt-1">
            <Badge variant="info">
              <InfoIcon className="size-3" aria-hidden />
              {t(`${K}.client_label`)}
            </Badge>
            <span className={VERDICT_TEXT}>{t(`${K}.client_text`)}</span>
          </div>
        ) : null}
      </CardContent>
      <CardFoot
        className={PAD}
        status={dirty ? <span className="text-on-surface font-medium">{t(`${K}.unsaved`)}</span> : undefined}
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" size="action" disabled={api.isSaving} onClick={discard}>
                {t(`${K}.discard`)}
              </Button>
            ) : null}
            <SaveButton
              type="button"
              size="action"
              label={t(`${K}.save`)}
              isSaving={api.isSaving}
              saved={saved}
              disabled={!dirty || api.isSaving}
              blockedReason={dirty && noPorts ? t(`${K}.ports_empty`) : null}
              onClick={() => void onSave()}
            />
          </>
        }
      />
    </Card>
  );
}
