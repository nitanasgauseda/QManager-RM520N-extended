"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  CheckCircle2Icon,
  Loader2Icon,
  MinusCircleIcon,
  SearchCheckIcon,
  SquareIcon,
  TriangleAlertIcon,
  XCircleIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useSiteTest } from "@/hooks/use-site-test";
import { cn } from "@/lib/utils";
import type { BypassPreset, SiteProbeResult, SiteTestStatus } from "@/types/traffic-engine";

import type { EngineMode } from "./engine-card";
import { failureReason } from "./failure-reason";
import { ResultAlert, type ResultTone } from "./result-alert";
import {
  CARD_BODY,
  CARD_DESC,
  CARD_HEAD,
  CARD_PAD,
  CARD_SHELL,
  CARD_TITLE,
  FOOTNOTE,
  HOSTS,
  ROWS,
  SITE_TEST,
} from "./shapes";

/** A pasted address or a bare name as a plain host name; null when it is not a public one. */
export function siteName(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    // URL lowercases and turns "ž" into punycode; the modem checks the name again.
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (url.port || url.username || url.password) return null;
    const host = url.hostname;
    return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host)
      ? host
      : null;
  } catch {
    return null;
  }
}

const covers = (domains: readonly string[], host: string) =>
  domains.some((d) => host === d || host.endsWith(`.${d}`));

function Chip({ result, label }: { result: SiteProbeResult | "pending"; label: string }) {
  if (result === "pending") {
    return (
      <Badge variant="info">
        <Loader2Icon className="size-3 motion-safe:animate-spin" aria-hidden="true" />
        {label}
      </Badge>
    );
  }
  if (result === "ok") {
    return (
      <Badge variant="success">
        <CheckCircle2Icon className="size-3" aria-hidden="true" />
        {label}
      </Badge>
    );
  }
  if (result === "stall") {
    return (
      <Badge variant="warning">
        <TriangleAlertIcon className="size-3" aria-hidden="true" />
        {label}
      </Badge>
    );
  }
  if (result === "skipped" || result === "failed") {
    return (
      <Badge variant="muted">
        <MinusCircleIcon className="size-3" aria-hidden="true" />
        {label}
      </Badge>
    );
  }
  return (
    <Badge variant="destructive">
      <XCircleIcon className="size-3" aria-hidden="true" />
      {label}
    </Badge>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li className={SITE_TEST.ROW}>
      <span className={SITE_TEST.KEY}>{label}</span>
      <span className="ml-auto">{children}</span>
    </li>
  );
}

interface SiteTestCardProps {
  preset: BypassPreset;
  mode: EngineMode | null;
  /** The Video Optimizer's saved host names. */
  domains: readonly string[];
  disabled: boolean;
  isSaving: boolean;
  /** Saves through the preset card's own path and toasts. */
  onUsePreset: (preset: BypassPreset) => Promise<boolean>;
}

/** Finds how one site is blocked on this line, and which preset opens it. */
export function SiteTestCard({
  preset,
  mode,
  domains,
  disabled,
  isSaving,
  onUsePreset,
}: SiteTestCardProps) {
  const { t } = useTranslation("local-network");
  const test = useSiteTest();
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const s = test.status;
  const shown = s && s.state !== "idle" ? s : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const host = siteName(input);
    if (!host) {
      setInputError(t("traffic_engine.site_invalid"));
      return;
    }
    setInputError(null);
    const result = await test.start(host);
    if (!result.ok) setInputError(failureReason(t, result) ?? t("traffic_engine.site_start_error"));
  };

  return (
    <Card id="traffic-engine-site-test" className={CARD_SHELL}>
      <CardHeader className={cn(CARD_PAD, CARD_HEAD)}>
        <CardTitle className={CARD_TITLE}>{t("traffic_engine.site_title")}</CardTitle>
        <CardDescription className={CARD_DESC}>{t("traffic_engine.site_desc")}</CardDescription>
      </CardHeader>
      <CardContent className={cn(CARD_PAD, CARD_BODY, "gap-4")}>
        <form className={SITE_TEST.FORM} onSubmit={(e) => void submit(e)}>
          <div className={SITE_TEST.INPUT_WRAP}>
            <Input
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className={HOSTS.INPUT}
              placeholder={t("traffic_engine.site_placeholder")}
              value={input}
              disabled={test.running}
              onChange={(e) => {
                setInput(e.target.value);
                setInputError(null);
              }}
              aria-label={t("traffic_engine.site_input")}
              aria-invalid={!!inputError}
              aria-describedby={inputError ? "te-site-error" : undefined}
            />
            {inputError ? (
              <FieldError id="te-site-error" className="mt-1.5">
                {inputError}
              </FieldError>
            ) : null}
          </div>
          {test.running ? (
            <Button type="button" variant="tonal" onClick={() => void test.stop()} disabled={test.busy}>
              <SquareIcon aria-hidden="true" />
              {t("traffic_engine.site_stop")}
            </Button>
          ) : (
            <Button type="submit" variant="tonal" disabled={!input.trim() || test.busy}>
              <SearchCheckIcon aria-hidden="true" />
              {t("traffic_engine.site_run")}
            </Button>
          )}
        </form>

        {shown ? (
          <>
            <Verdict
              s={shown}
              preset={preset}
              mode={mode}
              covered={covers(domains, shown.host ?? "")}
              action={(id) => (
                <Button
                  type="button"
                  onClick={() => void onUsePreset(id)}
                  disabled={disabled || isSaving}
                >
                  {t("traffic_engine.site_use_preset")}
                </Button>
              )}
            />
            <Steps s={shown} />
          </>
        ) : null}

        <p className={cn(FOOTNOTE, "mt-auto")}>{t("traffic_engine.site_scope")}</p>
      </CardContent>
    </Card>
  );
}

/** Every request the run made, in order. */
function Steps({ s }: { s: SiteTestStatus }) {
  const { t } = useTranslation("local-network");
  const result = (r: SiteProbeResult) => <Chip result={r} label={t(`traffic_engine.site_r_${r}`)} />;
  const live = s.state === "running";
  const pending = <Chip result="pending" label={t("traffic_engine.site_testing")} />;
  const presets = s.presets ?? [];
  const dnsDone = s.dns === "ok" || s.dns === "lying" || s.dns === "unknown" || !live;

  if (!live && !s.dns && !s.connect) return null;
  return (
    <ul className={ROWS}>
      <Row label={t("traffic_engine.site_step_dns")}>
        {live && !dnsDone ? (
          pending
        ) : s.dns === "ok" ? (
          <Chip result="ok" label={t("traffic_engine.site_dns_ok")} />
        ) : s.dns === "lying" ? (
          <Chip result="cert" label={t("traffic_engine.site_dns_lying")} />
        ) : (
          <Chip result="skipped" label={t("traffic_engine.site_dns_unknown")} />
        )}
      </Row>
      {s.connect ? (
        <Row label={t("traffic_engine.site_step_connect")}>
          {s.connect === "ok" ? (
            <Chip result="ok" label={t("traffic_engine.site_connected")} />
          ) : (
            result("connect")
          )}
        </Row>
      ) : live && s.stage === "connect" ? (
        <Row label={t("traffic_engine.site_step_connect")}>{pending}</Row>
      ) : null}
      {s.direct ? <Row label={t("traffic_engine.site_step_direct")}>{result(s.direct)}</Row> : null}
      {presets.length > 0 || (live && s.preset) ? (
        <li className={SITE_TEST.GROUP}>{t("traffic_engine.site_step_presets")}</li>
      ) : null}
      {presets.map((p) => (
        <Row key={p.id} label={t(`traffic_engine.preset_${p.id}`)}>
          {result(p.result)}
        </Row>
      ))}
      {live && s.preset ? <Row label={t(`traffic_engine.preset_${s.preset}`)}>{pending}</Row> : null}
    </ul>
  );
}

const ERROR_KEYS = new Set(["clock", "no_internet", "private_address", "no_engine", "engine_failed"]);

function Verdict({
  s,
  preset,
  mode,
  covered,
  action,
}: {
  s: SiteTestStatus;
  preset: BypassPreset;
  mode: EngineMode | null;
  covered: boolean;
  action: (id: BypassPreset) => ReactNode;
}) {
  const { t } = useTranslation("local-network");
  const host = s.host ?? "";

  if (s.state === "running") {
    return (
      <p role="status" className={FOOTNOTE}>
        {t("traffic_engine.site_running", { host })}
      </p>
    );
  }
  if (s.state === "stopped") {
    return (
      <Notice tone="info" title={t("traffic_engine.site_stopped", { host })} />
    );
  }
  if (s.state === "error") {
    const code = s.error && ERROR_KEYS.has(s.error) ? s.error : "interrupted";
    return (
      <Notice
        tone="warning"
        title={t("traffic_engine.site_error_title", { host })}
        body={t(`traffic_engine.site_error_${code}`)}
      />
    );
  }

  const dnsLink = (
    <Button asChild variant="tonal">
      <Link href="/local-network/dns-privacy">{t("traffic_engine.site_open_dns")}</Link>
    </Button>
  );
  const dnsBody = t(s.dns_privacy ? "traffic_engine.site_dns_private" : "traffic_engine.site_dns_body");

  switch (s.verdict) {
    case "open":
      return (
        <Notice
          tone="success"
          title={t("traffic_engine.site_open_title", { host })}
          body={t("traffic_engine.site_open_body")}
        />
      );
    case "dns":
      return (
        <>
          <Notice tone="info" title={t("traffic_engine.site_dns_title", { host })} body={dnsBody} />
          {s.dns_privacy ? null : <div className={SITE_TEST.ACTIONS}>{dnsLink}</div>}
        </>
      );
    case "address":
      return (
        <Notice
          tone="destructive"
          title={t("traffic_engine.site_address_title", { host })}
          body={t("traffic_engine.site_address_body")}
        />
      );
    case "no_site":
      return (
        <Notice
          tone="warning"
          title={t("traffic_engine.site_missing_title", { host })}
          body={t("traffic_engine.site_missing_body")}
        />
      );
    case "bypass": {
      const best = s.recommended ?? "standard";
      const name = t(`traffic_engine.preset_${best}`);
      const current = best === preset;
      // What still has to be true before the devices benefit.
      const next =
        mode === null
          ? "traffic_engine.site_next_mode"
          : mode === "video" && !covered
            ? "traffic_engine.site_next_host"
            : "traffic_engine.site_next_reload";
      return (
        <>
          <Notice
            tone="info"
            title={t(
              s.direct === "stall" ? "traffic_engine.site_slow_title" : "traffic_engine.site_name_title",
              { host },
            )}
            body={t(current ? "traffic_engine.site_bypass_current" : "traffic_engine.site_bypass_body", {
              preset: name,
            })}
          />
          {s.dns === "lying" ? (
            <Notice
              tone="warning"
              title={t("traffic_engine.site_dns_also")}
              body={s.dns_privacy ? dnsBody : t("traffic_engine.site_dns_also_body")}
            />
          ) : null}
          {!current || (s.dns === "lying" && !s.dns_privacy) ? (
            <div className={SITE_TEST.ACTIONS}>
              {current ? null : action(best)}
              {s.dns === "lying" && !s.dns_privacy ? dnsLink : null}
            </div>
          ) : null}
          <p className={FOOTNOTE}>
            {t(next)} {t("traffic_engine.site_passthrough")}
          </p>
        </>
      );
    }
    default:
      return (
        <Notice
          tone="warning"
          title={t(
            s.direct === "cert" ? "traffic_engine.site_cert_title" : "traffic_engine.site_none_title",
            { host },
          )}
          body={t(s.direct === "cert" ? "traffic_engine.site_none_cert" : "traffic_engine.site_none_body")}
        />
      );
  }
}

function Notice({ tone, title, body }: { tone: ResultTone; title: string; body?: string }) {
  return (
    <ResultAlert tone={tone}>
      <span className={SITE_TEST.VERDICT_TITLE}>{title}</span>
      {body ? <span className={SITE_TEST.VERDICT_BODY}>{body}</span> : null}
    </ResultAlert>
  );
}
