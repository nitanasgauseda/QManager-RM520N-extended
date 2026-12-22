"use client";

import * as React from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CheckIcon,
  ExternalLinkIcon,
  Loader2Icon,
  NetworkIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  ShieldIcon,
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
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SEGMENTED, SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useRemoteAccess,
  type DdnsAddress,
  type DdnsProvider,
  type RemoteAccessState,
} from "@/hooks/use-remote-access";
import { staggerContainer, staggerItem } from "@/lib/motion";
import { cn } from "@/lib/utils";

import { PasswordInput } from "../password-input";
import {
  CARD_BODY,
  CARD_DESC,
  CARD_GRID,
  CARD_CELL,
  CARD_PAD,
  CARD_SHELL,
  CARD_TITLE,
  CONTROL_FILL,
  GROUP_FILL,
  NOTICE,
  PAGE_HEAD,
  PAGE_ROOT,
  ROW,
  ROW_GROUP,
} from "../shapes";
import { CgnatCard } from "./cgnat-card";
import { FACT, FACT_TEXT, FIELD_ERROR, RECEIPT, SKELETON } from "./shapes";

const K = "remote_access";
const DUCK_SUFFIX = ".duckdns.org";

const glyph = (className: string) => (
  <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />
);

const fmtWhen = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

const fmtDate = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleDateString(locale, { dateStyle: "medium" });

/** The name the saved settings point at, if DuckDNS is configured. */
function duckHost(state: RemoteAccessState): string | null {
  const d = state.ddns;
  return d.provider === "duckdns" && d.domain ? `${d.domain}${DUCK_SUFFIX}` : null;
}

type DomainError = "required" | "subdomain" | "hostname" | "url" | null;

function domainError(provider: DdnsProvider, raw: string): DomainError {
  const v = raw.trim();
  if (!v) return "required";
  if (provider === "duckdns") return /^[a-z0-9-]{1,63}$/i.test(v) ? null : "subdomain";
  if (provider === "dynu") return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v) ? null : "hostname";
  return /^https:\/\/\S+$/i.test(v) ? null : "url";
}

/** A pasted full DuckDNS name is reduced to its subdomain. */
const normalizeDomain = (provider: DdnsProvider, raw: string) => {
  const v = raw.trim();
  return provider === "duckdns" && v.toLowerCase().endsWith(DUCK_SUFFIX) ? v.slice(0, -DUCK_SUFFIX.length) : v;
};

function Receipt({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={RECEIPT.ROW}>
      <span className={RECEIPT.LABEL}>{label}</span>
      {children}
    </div>
  );
}

function CardHead({ prefix }: { prefix: "ddns" | "cert" }) {
  const { t } = useTranslation("system-settings");
  return (
    <CardHeader className={CARD_PAD}>
      <CardTitle className={CARD_TITLE}>{t(`${K}.${prefix}.title`)}</CardTitle>
      <CardDescription className={CARD_DESC}>{t(`${K}.${prefix}.description`)}</CardDescription>
    </CardHeader>
  );
}

// -----------------------------------------------------------------------------
// Card A — Dynamic DNS
// -----------------------------------------------------------------------------

function DdnsCard({
  state,
  saveDdns,
  updateNow,
}: {
  state: RemoteAccessState;
  saveDdns: ReturnType<typeof useRemoteAccess>["saveDdns"];
  updateNow: ReturnType<typeof useRemoteAccess>["updateNow"];
}) {
  const { t, i18n } = useTranslation("system-settings");
  const saved = state.ddns;
  const savedAddress: DdnsAddress = saved.address ?? (state.public.cgnat ? "lan" : "public");

  const [enabled, setEnabled] = React.useState(saved.enabled);
  const [provider, setProvider] = React.useState<DdnsProvider>(saved.provider);
  const [address, setAddress] = React.useState<DdnsAddress>(savedAddress);
  const [domain, setDomain] = React.useState(saved.domain);
  const [token, setToken] = React.useState("");
  const [isSaving, setIsSaving] = React.useState(false);
  const [isUpdating, setIsUpdating] = React.useState(false);
  const { saved: savedFlash, markSaved } = useSaveFlash();

  const discard = React.useCallback(() => {
    setEnabled(saved.enabled);
    setProvider(saved.provider);
    setAddress(saved.address ?? (state.public.cgnat ? "lan" : "public"));
    setDomain(saved.domain);
    setToken("");
  }, [saved, state.public.cgnat]);

  const dirty =
    enabled !== saved.enabled ||
    provider !== saved.provider ||
    address !== savedAddress ||
    normalizeDomain(provider, domain) !== saved.domain ||
    token !== "";

  const needsToken = provider !== "custom";
  const domErr = enabled || domain.trim() ? domainError(provider, domain) : null;
  const tokenMissing = enabled && needsToken && token.trim() === "" && (!saved.token_set || provider !== saved.provider);
  const blockedReason = !dirty
    ? t(`${K}.ddns.blocked_clean`)
    : domErr
      ? t(`${K}.ddns.domain_error.${domErr}`)
      : tokenMissing
        ? t(`${K}.ddns.token_required.${provider === "dynu" ? "dynu" : "duckdns"}`)
        : null;

  const handleSave = async () => {
    setIsSaving(true);
    const res = await saveDdns({
      enabled,
      provider,
      address,
      domain: normalizeDomain(provider, domain),
      ...(needsToken && token.trim() ? { token: token.trim() } : {}),
    });
    setIsSaving(false);
    if (res.ok) {
      setToken("");
      setDomain(normalizeDomain(provider, domain));
      markSaved();
      toast.success(t(`${K}.toast.ddns_saved`));
    } else {
      toast.error(t(`${K}.toast.ddns_save_failed`), { description: t(`${K}.errors.${res.error ?? "failed"}`) });
    }
  };

  const handleUpdate = async () => {
    setIsUpdating(true);
    const res = await updateNow();
    setIsUpdating(false);
    if (res.ok && res.result !== "error") toast.success(t(`${K}.toast.updated`));
    else toast.error(t(`${K}.toast.update_failed`), res.ok ? undefined : { description: t(`${K}.errors.${res.error ?? "failed"}`) });
  };

  const domainLabel = t(`${K}.ddns.domain_label.${provider}`);
  const tokenLabel = t(`${K}.ddns.token_label.${provider === "dynu" ? "dynu" : "duckdns"}`);
  const busy = isSaving || isUpdating;

  return (
    <Card className={CARD_SHELL}>
      <CardHead prefix="ddns" />
      <CardContent className={cn(CARD_PAD, CARD_BODY, "gap-5")}>
        <div className={cn(ROW_GROUP, GROUP_FILL)}>
          <div className={ROW.ROOT}>
            <div className={ROW.TEXT}>
              <span className={ROW.LABEL}>{t(`${K}.ddns.enable_label`)}</span>
              <span className={ROW.CONSEQUENCE}>{t(`${K}.ddns.enable_consequence`)}</span>
            </div>
            <div className={ROW.CONTROL}>
              <SegmentedField
                value={enabled ? "on" : "off"}
                onValueChange={(v) => setEnabled(v === "on")}
                options={[
                  { value: "on", label: t(`${K}.ddns.on`) },
                  { value: "off", label: t(`${K}.ddns.off`) },
                ]}
                ariaLabel={t(`${K}.ddns.enable_label`)}
                breakpoint="never"
                disabled={busy}
                glyph={glyph}
              />
            </div>
          </div>

          <div className={ROW.ROOT}>
            <div className={ROW.TEXT}>
              <span className={ROW.LABEL}>{t(`${K}.ddns.provider_label`)}</span>
            </div>
            <div className={cn(ROW.CONTROL, CONTROL_FILL)}>
              <SegmentedField
                value={provider}
                onValueChange={setProvider}
                options={[
                  { value: "duckdns", label: "DuckDNS" },
                  { value: "dynu", label: "Dynu" },
                  { value: "custom", label: t(`${K}.ddns.provider_custom`) },
                ]}
                ariaLabel={t(`${K}.ddns.provider_label`)}
                disabled={busy}
                glyph={glyph}
              />
            </div>
          </div>

          <div className={ROW.ROOT}>
            <div className={ROW.TEXT}>
              <span className={ROW.LABEL}>{t(`${K}.ddns.address_label`)}</span>
              <span className={ROW.CONSEQUENCE}>{t(`${K}.ddns.address_consequence.${address}`)}</span>
            </div>
            <div className={cn(ROW.CONTROL, CONTROL_FILL)}>
              <SegmentedField
                value={address}
                onValueChange={setAddress}
                options={[
                  { value: "lan", label: t(`${K}.ddns.address_lan`) },
                  { value: "public", label: t(`${K}.ddns.address_public`) },
                ]}
                ariaLabel={t(`${K}.ddns.address_label`)}
                disabled={busy}
                glyph={glyph}
              />
            </div>
          </div>

          <div className={ROW.RAIL_ROOT}>
            <label htmlFor="ddns-domain" className={ROW.LABEL}>
              {domainLabel}
            </label>
            {provider === "duckdns" ? (
              <InputGroup host="container">
                <InputGroupInput
                  id="ddns-domain"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="myhome"
                  disabled={busy}
                  aria-invalid={domErr ? true : undefined}
                  aria-describedby={domErr ? "ddns-domain-error" : undefined}
                  className="font-mono"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText className="font-mono">{DUCK_SUFFIX}</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
            ) : (
              <Input
                id="ddns-domain"
                host="container"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder={provider === "dynu" ? "myhome.dynu.net" : "https://example.com/update?ip={ip}"}
                disabled={busy}
                aria-invalid={domErr ? true : undefined}
                aria-describedby={domErr ? "ddns-domain-error" : undefined}
                className="font-mono"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            )}
            {domErr && dirty ? (
              <span id="ddns-domain-error" className={FIELD_ERROR}>
                {t(`${K}.ddns.domain_error.${domErr}`)}
              </span>
            ) : provider === "custom" ? (
              <span className={ROW.CONSEQUENCE}>{t(`${K}.ddns.custom_hint`)}</span>
            ) : null}
          </div>

          {needsToken ? (
            <div className={ROW.RAIL_ROOT}>
              <label htmlFor="ddns-token" className={ROW.LABEL}>
                {tokenLabel}
              </label>
              <PasswordInput
                id="ddns-token"
                host="container"
                value={token}
                onChange={setToken}
                autoComplete="new-password"
                disabled={busy}
                invalid={tokenMissing && dirty}
                placeholder={saved.token_set && provider === saved.provider ? t(`${K}.ddns.token_saved`) : undefined}
                className="font-mono placeholder:font-sans"
              />
            </div>
          ) : null}
        </div>

        {state.public.cgnat === true ? (
          <div className={FACT}>
            <Badge variant="info">
              <NetworkIcon className="size-3" aria-hidden />
              {t(`${K}.ddns.cgnat_chip`)}
            </Badge>
            <p className={FACT_TEXT}>{t(`${K}.ddns.cgnat_text`)}</p>
          </div>
        ) : null}

        <div className={RECEIPT.STACK}>
          <Receipt label={t(`${K}.ddns.last_update`)}>
            {saved.last_update ? (
              <span className={RECEIPT.VALUE}>{fmtWhen(saved.last_update, i18n.language)}</span>
            ) : (
              <span className={RECEIPT.NONE}>{t(`${K}.ddns.never`)}</span>
            )}
          </Receipt>
          <Receipt label={t(`${K}.ddns.last_ip`)}>
            {saved.last_ip ? (
              <span className={RECEIPT.VALUE_MONO}>{saved.last_ip}</span>
            ) : (
              <span className={RECEIPT.NONE}>—</span>
            )}
          </Receipt>
          <Receipt label={t(`${K}.ddns.last_result`)}>
            {saved.last_result === "ok" ? (
              <Badge variant="success">
                <CheckCircle2Icon className="size-3" aria-hidden />
                {t(`${K}.ddns.result_ok`)}
              </Badge>
            ) : saved.last_result === "error" ? (
              <Badge variant="destructive">
                <XCircleIcon className="size-3" aria-hidden />
                {t(`${K}.ddns.result_error`)}
              </Badge>
            ) : (
              <span className={RECEIPT.NONE}>—</span>
            )}
          </Receipt>
        </div>

        <CardFoot
          status={dirty ? t(`${K}.ddns.unsaved`) : null}
          actions={
            <>
              {dirty ? (
                <Button type="button" variant="ghost" size="action" onClick={discard} disabled={busy}>
                  {t("common:actions.discard")}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="tonal-neutral"
                size="action"
                onClick={() => void handleUpdate()}
                disabled={busy || dirty || !saved.enabled}
              >
                {isUpdating ? (
                  <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
                ) : (
                  <RefreshCwIcon className="size-4" aria-hidden />
                )}
                {t(`${K}.ddns.update_now`)}
              </Button>
              <SaveButton
                isSaving={isSaving}
                saved={savedFlash}
                label={t(`${K}.ddns.save`)}
                blockedReason={blockedReason}
                onClick={() => void handleSave()}
                size="action"
              />
            </>
          }
        />
      </CardContent>
    </Card>
  );
}

// -----------------------------------------------------------------------------
// Card B — HTTPS certificate
// -----------------------------------------------------------------------------

function CertCard({
  state,
  issueCert,
  revertCert,
  switched,
}: {
  state: RemoteAccessState;
  issueCert: ReturnType<typeof useRemoteAccess>["issueCert"];
  revertCert: ReturnType<typeof useRemoteAccess>["revertCert"];
  switched: boolean;
}) {
  const { t, i18n } = useTranslation("system-settings");
  const cert = state.cert;
  const ddns = state.ddns;
  const host = cert.domain ?? duckHost(state);
  const [isStarting, setIsStarting] = React.useState(false);
  const [isReverting, setIsReverting] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  // Armed only by an issue this page started, so a result loaded on mount never toasts.
  const armed = React.useRef(false);

  React.useEffect(() => {
    if (!armed.current || cert.issuing) return;
    armed.current = false;
    if (cert.kind === "acme" && !cert.last_error) {
      toast.success(t(`${K}.toast.cert_issued`), { id: "remote-cert-issue" });
    } else {
      toast.error(t(`${K}.toast.cert_failed`), {
        id: "remote-cert-issue",
        description: cert.last_error ?? undefined,
      });
    }
  }, [cert.issuing, cert.kind, cert.last_error, t]);

  const canIssue = ddns.provider === "duckdns" && ddns.token_set && ddns.domain !== "";
  const busy = cert.issuing || isStarting || isReverting;

  const handleIssue = async () => {
    setIsStarting(true);
    armed.current = true;
    const res = await issueCert();
    setIsStarting(false);
    if (!res.ok) {
      armed.current = false;
      toast.error(t(`${K}.toast.cert_failed`), { description: t(`${K}.errors.${res.error ?? "failed"}`) });
    }
  };

  const handleRevert = async () => {
    setConfirmOpen(false);
    setIsReverting(true);
    const res = await revertCert();
    setIsReverting(false);
    if (res.ok) toast.success(t(`${K}.toast.reverted`));
    else toast.error(t(`${K}.toast.revert_failed`), { description: t(`${K}.errors.${res.error ?? "failed"}`) });
  };

  const status = cert.issuing ? (
    <span className="inline-flex items-center gap-2 font-medium">
      <Loader2Icon className="size-4 flex-none motion-safe:animate-spin" aria-hidden />
      {t(`${K}.cert.issuing`)}
    </span>
  ) : !canIssue ? (
    t(`${K}.cert.needs_duckdns`)
  ) : null;

  return (
    <Card className={CARD_SHELL}>
      <CardHead prefix="cert" />
      <CardContent className={cn(CARD_PAD, CARD_BODY, "gap-5")}>
        <div className={cn(RECEIPT.STACK, GROUP_FILL)}>
          <Receipt label={t(`${K}.cert.kind`)}>
            {cert.kind === "acme" ? (
              <Badge variant="success">
                <ShieldCheckIcon className="size-3" aria-hidden />
                {t(`${K}.cert.kind_acme`)}
              </Badge>
            ) : (
              <Badge variant="muted">
                <ShieldIcon className="size-3" aria-hidden />
                {t(`${K}.cert.kind_self`)}
              </Badge>
            )}
          </Receipt>
          <Receipt label={t(`${K}.cert.domain`)}>
            {cert.domain ? (
              <span className={RECEIPT.VALUE_MONO}>{cert.domain}</span>
            ) : (
              <span className={RECEIPT.NONE}>—</span>
            )}
          </Receipt>
          <Receipt label={t(`${K}.cert.expires`)}>
            {cert.expires ? (
              <span className={RECEIPT.VALUE}>{fmtDate(cert.expires, i18n.language)}</span>
            ) : (
              <span className={RECEIPT.NONE}>—</span>
            )}
          </Receipt>
        </div>

        {switched ? (
          <div className={cn(NOTICE.BOX, NOTICE.INFO)}>
            <ShieldCheckIcon className={NOTICE.GLYPH} aria-hidden />
            <span className={NOTICE.TEXT}>{t(`${K}.cert.switched`, { host: host ?? "" })}</span>
          </div>
        ) : null}

        {cert.last_error && !cert.issuing ? (
          <div className={cn(NOTICE.BOX, NOTICE.FAILED)}>
            <AlertCircleIcon className={NOTICE.GLYPH} aria-hidden />
            <div className={NOTICE.STACK}>
              <span className={NOTICE.TEXT}>{t(`${K}.cert.last_failed`)}</span>
              <span className={NOTICE.DETAIL}>{cert.last_error}</span>
            </div>
          </div>
        ) : null}

        <div className={FACT}>
          <p className={FACT_TEXT}>{host ? t(`${K}.cert.reach`, { host }) : t(`${K}.cert.reach_generic`)}</p>
          {cert.kind === "acme" && host ? (
            <Button asChild variant="ghost" size="sm" className="-ml-3">
              <a href={`https://${host}/`} target="_blank" rel="noreferrer">
                <ExternalLinkIcon className="size-4" aria-hidden />
                <span className="font-mono text-xs">{`https://${host}`}</span>
              </a>
            </Button>
          ) : null}
        </div>

        <CardFoot
          status={status}
          actions={
            <>
              {cert.kind === "acme" ? (
                <Button
                  type="button"
                  variant="tonal-neutral"
                  size="action"
                  onClick={() => setConfirmOpen(true)}
                  disabled={busy}
                >
                  {isReverting ? <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden /> : null}
                  {t(`${K}.cert.revert`)}
                </Button>
              ) : null}
              <Button type="button" size="action" onClick={() => void handleIssue()} disabled={!canIssue || busy}>
                {cert.issuing || isStarting ? (
                  <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
                ) : (
                  <ShieldCheckIcon className="size-4" aria-hidden />
                )}
                {t(`${K}.cert.issue`)}
              </Button>
            </>
          }
        />
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${K}.cert.revert_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.cert.revert_description`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleRevert();
              }}
            >
              {t(`${K}.cert.revert`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function CardSkeleton({ prefix }: { prefix: "ddns" | "cert" }) {
  return (
    <Card className={CARD_SHELL} aria-hidden="true">
      <CardHead prefix={prefix} />
      <CardContent className={cn(CARD_PAD, CARD_BODY, "gap-5")}>
        {prefix === "ddns" ? <Skeleton className={SKELETON.GROUP} /> : null}
        <div className={RECEIPT.STACK}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className={SKELETON.ROW} />
          ))}
        </div>
        <CardFoot liveStatus={false} actions={<Skeleton className={SKELETON.ACTION} />} />
      </CardContent>
    </Card>
  );
}

export default function RemoteAccess() {
  const { t } = useTranslation("system-settings");
  const ra = useRemoteAccess();

  let body: React.ReactNode;
  if (ra.state) {
    body = (
      <>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <DdnsCard
            state={ra.state}
            saveDdns={ra.saveDdns}
            updateNow={ra.updateNow}
          />
        </motion.div>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <CertCard state={ra.state} issueCert={ra.issueCert} revertCert={ra.revertCert} switched={ra.switched} />
        </motion.div>
      </>
    );
  } else if (ra.isLoading) {
    body = (
      <>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <CardSkeleton prefix="ddns" />
        </motion.div>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <CardSkeleton prefix="cert" />
        </motion.div>
      </>
    );
  } else {
    body = (
      <motion.div variants={staggerItem} className={CARD_CELL}>
        <Card className={CARD_SHELL}>
          <CardContent className={cn(CARD_PAD, "flex flex-col items-start gap-3")}>
            <Badge variant="destructive">
              <AlertCircleIcon className="size-3" aria-hidden />
              {t(`${K}.load_failed`)}
            </Badge>
            <Button type="button" variant="tonal-neutral" size="action" onClick={() => void ra.refresh()}>
              {t(`${K}.retry`)}
            </Button>
          </CardContent>
        </Card>
      </motion.div>
    );
  }

  return (
    <motion.div className={PAGE_ROOT} variants={staggerContainer} initial="hidden" animate="visible">
      <motion.div variants={staggerItem}>
        <div className={PAGE_HEAD.ROOT}>
          <div className={PAGE_HEAD.TITLES}>
            <h1 className={PAGE_HEAD.TITLE}>{t(`${K}.page.title`)}</h1>
            <p className={PAGE_HEAD.DESC}>{t(`${K}.page.description`)}</p>
          </div>
        </div>
      </motion.div>
      <motion.div className={CARD_GRID} variants={staggerContainer}>
        {body}
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <CgnatCard />
        </motion.div>
      </motion.div>
    </motion.div>
  );
}
