"use client";

import * as React from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  KeyRoundIcon,
  Loader2Icon,
  MinusCircleIcon,
  PackageXIcon,
  SendIcon,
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
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { HintIcon } from "@/components/ui/hint-icon";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { SEGMENTED, SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useHomeAssistant, type HomeAutoState, type MqttConfig, type MqttState } from "@/hooks/use-home-assistant";
import { copyText } from "@/lib/clipboard";
import { staggerContainer, staggerItem } from "@/lib/motion";
import { cn } from "@/lib/utils";

import { PasswordInput } from "../password-input";
import {
  CARD_BODY,
  CARD_CELL,
  CARD_DESC,
  CARD_PAD,
  CARD_SHELL,
  CARD_TITLE,
  NOTICE,
  PAGE_HEAD,
  PAGE_ROOT,
  ROW,
  ROW_GROUP,
  SKELETON as SS,
} from "../shapes";
import {
  FIELD_ERROR,
  GROUP_GRID,
  PAGE_STACK,
  PAIR,
  RAIL_FIELD_MONO,
  RAIL_FIELD_NUMBER,
  RECEIPT,
  SKELETON,
  SPLIT,
  TOKEN_BOX,
} from "./shapes";

const K = "home_assistant";
const METRICS_PATH = "/cgi-bin/quecmanager/public/metrics.sh";

const glyph = (className: string) => <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />;

const fmtWhen = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

const MQTT_BADGE: Record<MqttState, { variant: BadgeVariant; Icon: typeof CheckCircle2Icon }> = {
  ok: { variant: "success", Icon: CheckCircle2Icon },
  error: { variant: "destructive", Icon: XCircleIcon },
  no_client: { variant: "warning", Icon: PackageXIcon },
  off: { variant: "muted", Icon: MinusCircleIcon },
};

function Receipt({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={RECEIPT.ROW}>
      <span className={RECEIPT.LABEL}>{label}</span>
      {children}
    </div>
  );
}

function OnOff({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("system-settings");
  return (
    <SegmentedField
      value={value ? "on" : "off"}
      onValueChange={(v) => onChange(v === "on")}
      options={[
        { value: "off", label: t(`${K}.off`) },
        { value: "on", label: t(`${K}.on`) },
      ]}
      ariaLabel={label}
      breakpoint="never"
      disabled={disabled}
      glyph={glyph}
    />
  );
}

function CardHead({ prefix }: { prefix: "mqtt" | "prometheus" }) {
  const { t } = useTranslation("system-settings");
  return (
    <CardHeader className={CARD_PAD}>
      <CardTitle className={CARD_TITLE}>{t(`${K}.${prefix}.title`)}</CardTitle>
      <CardDescription className={CARD_DESC}>{t(`${K}.${prefix}.description`)}</CardDescription>
    </CardHeader>
  );
}

type Hook = ReturnType<typeof useHomeAssistant>;
type MqttDraft = Omit<MqttConfig, "port" | "interval"> & { port: string; interval: string };

const toDraft = (c: MqttConfig): MqttDraft => ({ ...c, port: String(c.port), interval: String(c.interval) });

// -----------------------------------------------------------------------------
// MQTT
// -----------------------------------------------------------------------------

function MqttCard({ state, hook }: { state: HomeAutoState; hook: Hook }) {
  const { t, i18n } = useTranslation("system-settings");
  const saved = React.useMemo(() => toDraft(state.config.mqtt), [state.config.mqtt]);
  const [edits, setEdits] = React.useState<Partial<MqttDraft>>({});
  const d = React.useMemo(() => ({ ...saved, ...edits }), [saved, edits]);
  const set = <F extends keyof MqttDraft>(f: F, v: MqttDraft[F]) => setEdits((p) => ({ ...p, [f]: v }));
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState<null | "save" | "test" | "install">(null);
  const { saved: savedFlash, markSaved } = useSaveFlash();

  const dirty = (Object.keys(d) as (keyof MqttDraft)[]).some((k) => d[k] !== saved[k]) || password !== "";
  const portN = Number(d.port);
  const intN = Number(d.interval);
  const hostErr = d.enabled && d.host.trim() === "";
  const portErr = !/^\d{1,5}$/.test(d.port) || portN < 1 || portN > 65535;
  const intErr = !/^\d{1,3}$/.test(d.interval) || intN < 30 || intN > 600;
  const topicErr = !/^[A-Za-z0-9_\-/]{1,64}$/.test(d.topic.trim());
  const blockedReason = !dirty
    ? t(`${K}.blocked_clean`)
    : hostErr
      ? t(`${K}.mqtt.host_required`)
      : portErr
        ? t(`${K}.mqtt.port_error`)
        : intErr
          ? t(`${K}.mqtt.interval_error`)
          : topicErr
            ? t(`${K}.mqtt.topic_error`)
            : null;

  const mqttStatus = state.status.mqtt;
  const stateKey: MqttState = !state.config.mqtt.enabled
    ? "off"
    : state.client === "none"
      ? "no_client"
      : (mqttStatus?.state ?? "off");
  const badge = MQTT_BADGE[stateKey];

  const handleSave = async () => {
    setBusy("save");
    const res = await hook.save({
      mqtt: {
        enabled: d.enabled,
        host: d.host.trim(),
        port: portN,
        username: d.username.trim(),
        interval: intN,
        discovery: d.discovery,
        topic: d.topic.trim(),
      },
      prometheus: state.config.prometheus,
      ...(password ? { password } : {}),
    });
    setBusy(null);
    if (res.ok) {
      setEdits({});
      setPassword("");
      markSaved();
      toast.success(t(`${K}.toast.mqtt_saved`));
    } else {
      toast.error(t(`${K}.toast.save_failed`), { description: res.detail || undefined });
    }
  };

  const handleTest = async () => {
    setBusy("test");
    const res = await hook.test();
    setBusy(null);
    if (res.ok) toast.success(t(`${K}.toast.test_ok`));
    else toast.error(t(`${K}.toast.test_failed`), { description: res.detail || undefined });
  };

  // Armed by an install this page started, so a finished install loaded on mount never toasts.
  const installArmed = React.useRef(false);
  const installState = state.status.install?.state;
  React.useEffect(() => {
    if (!installArmed.current || installState === "running") return;
    installArmed.current = false;
    if (installState === "done") toast.success(t(`${K}.toast.installed`), { id: "ha-install" });
    else toast.error(t(`${K}.toast.install_failed`), { id: "ha-install" });
  }, [installState, t]);

  const handleInstall = async () => {
    setBusy("install");
    const res = await hook.installClient();
    setBusy(null);
    if (!res.ok) {
      toast.error(t(`${K}.toast.install_failed`), { description: res.detail || undefined });
    } else if (res.state === "running") {
      installArmed.current = true;
      toast.success(t(`${K}.toast.install_started`));
    } else {
      toast.success(t(`${K}.toast.installed`));
    }
  };

  const disabled = busy !== null;
  const spin = <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />;

  return (
    <Card className={CARD_SHELL}>
      <CardHead prefix="mqtt" />
      <CardContent className={cn(CARD_PAD, CARD_BODY, "gap-5")}>
        <div className={PAIR}>
          <Receipt label={t(`${K}.mqtt.status`)}>
            <Badge variant={badge.variant}>
              <badge.Icon className="size-3" aria-hidden />
              {t(`${K}.mqtt.state.${stateKey}`)}
            </Badge>
          </Receipt>
          <Receipt label={t(`${K}.mqtt.last_ok`)}>
            {mqttStatus?.last_ok ? (
              <span className={RECEIPT.VALUE}>{fmtWhen(mqttStatus.last_ok, i18n.language)}</span>
            ) : (
              <span className={RECEIPT.NONE}>{t(`${K}.never`)}</span>
            )}
          </Receipt>
        </div>

        {stateKey === "error" && mqttStatus?.error ? (
          <div className={cn(NOTICE.BOX, NOTICE.FAILED)}>
            <AlertCircleIcon className={NOTICE.GLYPH} aria-hidden />
            <div className={NOTICE.STACK}>
              <span className={NOTICE.TEXT}>{t(`${K}.mqtt.last_failed`)}</span>
              <span className={NOTICE.DETAIL}>{mqttStatus.error}</span>
            </div>
          </div>
        ) : null}

        {state.client === "none" ? (
          <div className={cn(NOTICE.BOX, NOTICE.STALE, "flex-wrap items-center")}>
            <AlertTriangleIcon className={NOTICE.GLYPH} aria-hidden />
            <span className={cn(NOTICE.TEXT, "min-w-0 flex-1")}>{t(`${K}.mqtt.no_client`)}</span>
            <Button type="button" size="sm" onClick={() => void handleInstall()} disabled={disabled || hook.installing}>
              {busy === "install" || hook.installing ? spin : <DownloadIcon className="size-4" aria-hidden />}
              {hook.installing ? t(`${K}.mqtt.installing`) : t(`${K}.mqtt.install`)}
            </Button>
          </div>
        ) : null}

        <div className={cn(ROW_GROUP, GROUP_GRID)}>
          <div className={ROW.ROOT}>
            <div className={ROW.TEXT}>
              <span className={ROW.LABEL}>{t(`${K}.mqtt.enable_label`)}</span>
            </div>
            <div className={ROW.CONTROL}>
              <OnOff label={t(`${K}.mqtt.enable_label`)} value={d.enabled} onChange={(v) => set("enabled", v)} disabled={disabled} />
            </div>
          </div>

          <div className={ROW.ROOT}>
            <div className={ROW.TEXT}>
              <span className={cn(ROW.LABEL, "inline-flex items-center gap-1.5")}>
                {t(`${K}.mqtt.discovery`)}
                <HintIcon label={t(`${K}.mqtt.discovery`)}>{t(`${K}.mqtt.discovery_hint`)}</HintIcon>
              </span>
            </div>
            <div className={ROW.CONTROL}>
              <OnOff label={t(`${K}.mqtt.discovery`)} value={d.discovery} onChange={(v) => set("discovery", v)} disabled={disabled} />
            </div>
          </div>

          <div className={ROW.RAIL_ROOT}>
            <label htmlFor="mqtt-host" className={ROW.LABEL}>
              {t(`${K}.mqtt.host`)}
            </label>
            <Input
              id="mqtt-host"
              host="container"
              value={d.host}
              onChange={(e) => set("host", e.target.value)}
              placeholder="192.168.1.10"
              disabled={disabled}
              aria-invalid={hostErr && dirty ? true : undefined}
              className={RAIL_FIELD_MONO}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {hostErr && dirty ? <span className={FIELD_ERROR}>{t(`${K}.mqtt.host_required`)}</span> : null}
          </div>

          <div className={ROW.RAIL_ROOT}>
            <label htmlFor="mqtt-port" className={ROW.LABEL}>
              {t(`${K}.mqtt.port`)}
            </label>
            <Input
              id="mqtt-port"
              host="container"
              inputMode="numeric"
              value={d.port}
              onChange={(e) => set("port", e.target.value.trim())}
              disabled={disabled}
              aria-invalid={portErr || undefined}
              className={RAIL_FIELD_NUMBER}
            />
            {portErr ? <span className={FIELD_ERROR}>{t(`${K}.mqtt.port_error`)}</span> : null}
          </div>

          <div className={ROW.RAIL_ROOT}>
            <label htmlFor="mqtt-user" className={ROW.LABEL}>
              {t(`${K}.mqtt.username`)}
            </label>
            <Input
              id="mqtt-user"
              host="container"
              value={d.username}
              onChange={(e) => set("username", e.target.value)}
              placeholder={t(`${K}.mqtt.optional`)}
              disabled={disabled}
              className={cn(RAIL_FIELD_MONO, "placeholder:font-sans")}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </div>

          <div className={ROW.RAIL_ROOT}>
            <label htmlFor="mqtt-password" className={ROW.LABEL}>
              {t(`${K}.mqtt.password`)}
            </label>
            <PasswordInput
              id="mqtt-password"
              host="container"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              disabled={disabled}
              placeholder={state.password_set ? t(`${K}.mqtt.password_saved`) : t(`${K}.mqtt.optional`)}
              className="font-mono placeholder:font-sans"
            />
          </div>

          <div className={ROW.RAIL_ROOT}>
            <label htmlFor="mqtt-topic" className={ROW.LABEL}>
              {t(`${K}.mqtt.topic`)}
            </label>
            <Input
              id="mqtt-topic"
              host="container"
              value={d.topic}
              onChange={(e) => set("topic", e.target.value)}
              disabled={disabled}
              aria-invalid={topicErr || undefined}
              className={RAIL_FIELD_MONO}
              autoCapitalize="off"
              spellCheck={false}
            />
            {topicErr ? <span className={FIELD_ERROR}>{t(`${K}.mqtt.topic_error`)}</span> : null}
          </div>

          <div className={ROW.RAIL_ROOT}>
            <label htmlFor="mqtt-interval" className={ROW.LABEL}>
              {t(`${K}.mqtt.interval`)}
            </label>
            <InputGroup host="container" className={RAIL_FIELD_NUMBER}>
              <InputGroupInput
                id="mqtt-interval"
                inputMode="numeric"
                value={d.interval}
                onChange={(e) => set("interval", e.target.value.trim())}
                disabled={disabled}
                aria-invalid={intErr || undefined}
                className="tabular-nums"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>{t(`${K}.mqtt.seconds`)}</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            {intErr ? <span className={FIELD_ERROR}>{t(`${K}.mqtt.interval_error`)}</span> : null}
          </div>
        </div>

        <CardFoot
          status={dirty ? t(`${K}.unsaved`) : null}
          actions={
            <>
              {dirty ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="action"
                  onClick={() => {
                    setEdits({});
                    setPassword("");
                  }}
                  disabled={disabled}
                >
                  {t("common:actions.discard")}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="tonal-neutral"
                size="action"
                onClick={() => void handleTest()}
                disabled={disabled || dirty || !state.config.mqtt.enabled || state.client === "none"}
              >
                {busy === "test" ? spin : <SendIcon className="size-4" aria-hidden />}
                {t(`${K}.mqtt.test`)}
              </Button>
              <SaveButton
                isSaving={busy === "save"}
                saved={savedFlash}
                label={t(`${K}.save`)}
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
// Prometheus
// -----------------------------------------------------------------------------

function PrometheusCard({ state, hook }: { state: HomeAutoState; hook: Hook }) {
  const { t } = useTranslation("system-settings");
  const savedOn = state.config.prometheus.enabled;
  const [edit, setEdit] = React.useState<boolean | null>(null);
  const enabled = edit ?? savedOn;
  const dirty = enabled !== savedOn;
  const [busy, setBusy] = React.useState<null | "save" | "token">(null);
  const [token, setToken] = React.useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const { saved: savedFlash, markSaved } = useSaveFlash();
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => {
    const id = window.setTimeout(() => setOrigin(`${window.location.protocol}//${window.location.host}`), 0);
    return () => window.clearTimeout(id);
  }, []);
  const url = `${origin || "http://<host>"}${METRICS_PATH}`;

  const handleSave = async () => {
    setBusy("save");
    const res = await hook.save({ mqtt: state.config.mqtt, prometheus: { enabled } });
    setBusy(null);
    if (res.ok) {
      setEdit(null);
      markSaved();
      toast.success(t(`${K}.toast.prometheus_saved`));
    } else {
      toast.error(t(`${K}.toast.save_failed`), { description: res.detail || undefined });
    }
  };

  const handleToken = async () => {
    setConfirmOpen(false);
    setBusy("token");
    const res = await hook.newToken();
    setBusy(null);
    if (res.ok && res.token) {
      setToken(res.token);
      toast.success(t(`${K}.toast.token_created`));
    } else {
      toast.error(t(`${K}.toast.token_failed`), { description: res.detail || undefined });
    }
  };

  const copy = async (text: string) => {
    if (await copyText(text)) toast.success(t(`${K}.toast.copied`));
    else toast.error(t(`${K}.toast.copy_failed`));
  };

  const disabled = busy !== null;
  const tokenButton = (
    <Button
      type="button"
      variant="tonal-neutral"
      size="sm"
      onClick={() => (state.token_set ? setConfirmOpen(true) : void handleToken())}
      disabled={disabled}
    >
      {busy === "token" ? (
        <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
      ) : (
        <KeyRoundIcon className="size-4" aria-hidden />
      )}
      {state.token_set ? t(`${K}.prometheus.replace_token`) : t(`${K}.prometheus.new_token`)}
    </Button>
  );

  return (
    <Card className={CARD_SHELL}>
      <CardHead prefix="prometheus" />
      <CardContent className={cn(CARD_PAD, CARD_BODY, "gap-5")}>
        <div className={SPLIT}>
          <div className={ROW_GROUP}>
            <div className={ROW.ROOT}>
              <div className={ROW.TEXT}>
                <span className={ROW.LABEL}>{t(`${K}.prometheus.enable_label`)}</span>
                <span className={ROW.CONSEQUENCE}>{t(`${K}.prometheus.enable_consequence`)}</span>
              </div>
              <div className={ROW.CONTROL}>
                <OnOff
                  label={t(`${K}.prometheus.enable_label`)}
                  value={enabled}
                  onChange={(v) => setEdit(v === savedOn ? null : v)}
                  disabled={disabled}
                />
              </div>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <div className={RECEIPT.STACK}>
              <Receipt label={t(`${K}.prometheus.token`)}>
                <span className={RECEIPT.ACTIONS}>
                  {state.token_set ? (
                    <Badge variant="info">
                      <KeyRoundIcon className="size-3" aria-hidden />
                      {t(`${K}.prometheus.token_set`)}
                    </Badge>
                  ) : (
                    <span className={RECEIPT.NONE}>{t(`${K}.prometheus.token_none`)}</span>
                  )}
                </span>
              </Receipt>
              <Receipt label={t(`${K}.prometheus.url`)}>
                <span className={RECEIPT.ACTIONS}>
                  <span className={RECEIPT.VALUE_MONO} title={url}>
                    {url}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void copy(url)}
                    aria-label={t(`${K}.prometheus.copy_url`)}
                  >
                    <CopyIcon className="size-3.5" aria-hidden />
                  </Button>
                </span>
              </Receipt>
            </div>

            {token ? (
              <div className={TOKEN_BOX.ROOT}>
                <div className={TOKEN_BOX.LINE}>
                  <code className={TOKEN_BOX.VALUE}>{token}</code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void copy(token)}
                    aria-label={t(`${K}.prometheus.copy_token`)}
                  >
                    <CopyIcon className="size-3.5" aria-hidden />
                  </Button>
                </div>
                <span className={TOKEN_BOX.NOTE}>{t(`${K}.prometheus.token_once`)}</span>
              </div>
            ) : null}

            <div className="flex items-center gap-1.5">
              {tokenButton}
              <HintIcon label={t(`${K}.prometheus.token`)}>{t(`${K}.prometheus.token_hint`)}</HintIcon>
            </div>
          </div>
        </div>

        <CardFoot
          status={
            dirty ? t(`${K}.unsaved`) : enabled && !state.token_set ? t(`${K}.prometheus.needs_token`) : null
          }
          actions={
            <>
              {dirty ? (
                <Button type="button" variant="ghost" size="action" onClick={() => setEdit(null)} disabled={disabled}>
                  {t("common:actions.discard")}
                </Button>
              ) : null}
              <SaveButton
                isSaving={busy === "save"}
                saved={savedFlash}
                label={t(`${K}.save`)}
                blockedReason={dirty ? null : t(`${K}.blocked_clean`)}
                onClick={() => void handleSave()}
                size="action"
              />
            </>
          }
        />
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${K}.prometheus.replace_title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${K}.prometheus.replace_description`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleToken();
              }}
            >
              {t(`${K}.prometheus.replace_token`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function CardSkeleton({ prefix }: { prefix: "mqtt" | "prometheus" }) {
  const toggle = (i: number) => (
    <div key={`t${i}`} className={ROW.ROOT}>
      <div className={ROW.TEXT}>
        <Skeleton className={cn(SS.TIME.LABEL, "w-36")} />
      </div>
      <div className={ROW.CONTROL}>
        <Skeleton className={SS.REBOOT.PILL} />
      </div>
    </div>
  );
  const receipts = (
    <div className={prefix === "mqtt" ? PAIR : RECEIPT.STACK}>
      {[0, 1].map((i) => (
        <Skeleton key={i} className={SKELETON.ROW} />
      ))}
    </div>
  );
  return (
    <Card className={CARD_SHELL} aria-hidden="true">
      <CardHead prefix={prefix} />
      <CardContent className={cn(CARD_PAD, CARD_BODY, "gap-5")}>
        {prefix === "mqtt" ? (
          <>
            {receipts}
            <div className={cn(ROW_GROUP, GROUP_GRID)}>
              {[0, 1].map(toggle)}
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className={ROW.RAIL_ROOT}>
                  <Skeleton className={cn(SS.TIME.LABEL, "w-28")} />
                  <Skeleton className={SKELETON.FIELD} />
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className={SPLIT}>
            <div className={ROW_GROUP}>{toggle(0)}</div>
            {receipts}
          </div>
        )}
        <CardFoot liveStatus={false} actions={<Skeleton className={SKELETON.ACTION} />} />
      </CardContent>
    </Card>
  );
}

export default function HomeAssistant() {
  const { t } = useTranslation("system-settings");
  const ha = useHomeAssistant();

  let body: React.ReactNode;
  if (ha.state) {
    body = (
      <>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <MqttCard state={ha.state} hook={ha} />
        </motion.div>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <PrometheusCard state={ha.state} hook={ha} />
        </motion.div>
      </>
    );
  } else if (ha.isLoading) {
    body = (
      <>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <CardSkeleton prefix="mqtt" />
        </motion.div>
        <motion.div variants={staggerItem} className={CARD_CELL}>
          <CardSkeleton prefix="prometheus" />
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
            <Button type="button" variant="tonal-neutral" size="action" onClick={() => void ha.refresh()}>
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
      <motion.div className={PAGE_STACK} variants={staggerContainer}>
        {body}
      </motion.div>
    </motion.div>
  );
}
