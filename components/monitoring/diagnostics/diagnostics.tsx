"use client";

import * as React from "react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CircleSlashIcon,
  Loader2Icon,
  PlayIcon,
  SearchXIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { MonitoringPageHeader } from "@/components/monitoring/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useNetworkDiagnostics,
  type DiagErrorCode,
  type DiagOutcome,
  type DiagTool,
  type DnsResult,
  type MtuResult,
  type PingResult,
  type TraceResult,
} from "@/hooks/use-network-diagnostics";
import { staggerContainer, staggerItem } from "@/lib/motion";
import { cn } from "@/lib/utils";

import {
  BODY,
  CARD,
  CARD_DESC,
  CARD_GRID,
  CARD_TITLE,
  EMPTY,
  FIELD,
  FIELD_LABEL,
  FIELD_NARROW,
  FIELDS,
  HOP,
  HOP_TTL,
  PAD,
  PAGE_ROOT,
  RESULT,
  ROW,
  ROW_LABEL,
  ROW_MUTED,
  ROW_VALUE,
  ROW_VALUE_MONO,
  ROWS,
  SKELETON_CHIP,
  SKELETON_HOP,
  SKELETON_ROW,
  THROTTLE,
} from "./shapes";
import { ThrottleCard } from "./throttle-card";

const K = "netDiagnostics";

type Diag = ReturnType<typeof useNetworkDiagnostics>;

const clampInt = (raw: string, min: number, max: number, fallback: number) => {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const validHost = (v: string) => v.trim() !== "" && !/\s/.test(v.trim());

function Row({ label, value, mono, muted }: { label: string; value: string; mono?: boolean; muted?: boolean }) {
  return (
    <div className={ROW}>
      <span className={ROW_LABEL}>{label}</span>
      <span className={muted ? ROW_MUTED : mono ? ROW_VALUE_MONO : ROW_VALUE} title={value}>
        {value}
      </span>
    </div>
  );
}

function ResultSkeleton({ hops = false }: { hops?: boolean }) {
  return (
    <div className={RESULT} aria-hidden>
      <Skeleton className={SKELETON_CHIP} />
      <div className={ROWS}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className={hops ? SKELETON_HOP : SKELETON_ROW} />
        ))}
      </div>
    </div>
  );
}

function ErrorState({ code }: { code: DiagErrorCode }) {
  const { t } = useTranslation("common");
  return (
    <div className={RESULT}>
      <div>
        <Badge variant="destructive">
          <AlertCircleIcon className="size-3" aria-hidden />
          {t(`${K}.errors.${code}`)}
        </Badge>
      </div>
    </div>
  );
}

/** The shared frame: header, fields, result region, then the run action on the bottom edge. */
function ToolCard({
  tool,
  diag,
  fields,
  canRun,
  onRun,
  children,
  hops,
}: {
  tool: DiagTool;
  diag: Diag;
  fields: React.ReactNode;
  canRun: boolean;
  onRun: () => void;
  children: React.ReactNode;
  hops?: boolean;
}) {
  const { t } = useTranslation("common");
  const isRunning = diag.running === tool;
  const error = diag.errors[tool];
  const hasResult = diag.results[tool] !== undefined;

  let result: React.ReactNode;
  if (isRunning) result = <ResultSkeleton hops={hops} />;
  else if (error) result = <ErrorState code={error} />;
  else if (hasResult) result = <div className={RESULT}>{children}</div>;
  else result = <p className={cn(RESULT, EMPTY)}>{t(`${K}.empty`)}</p>;

  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className={CARD_TITLE}>{t(`${K}.${tool}.title`)}</CardTitle>
        <CardDescription className={CARD_DESC}>{t(`${K}.${tool}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(PAD, BODY)}>
        <div className={FIELDS}>{fields}</div>
        <div className={RESULT} aria-busy={isRunning || undefined}>
          {result}
        </div>
        <CardFoot
          status={diag.running && !isRunning ? t(`${K}.other_running`) : null}
          actions={
            <Button type="button" onClick={onRun} disabled={!canRun || diag.running !== null}>
              {isRunning ? (
                <Loader2Icon className="size-4 motion-safe:animate-spin" aria-hidden />
              ) : (
                <PlayIcon className="size-4" aria-hidden />
              )}
              {isRunning ? t(`${K}.running`) : t(`${K}.${tool}.run`)}
            </Button>
          }
        />
      </CardContent>
    </Card>
  );
}

function useAnnounce() {
  const { t } = useTranslation("common");
  return React.useCallback(
    <T extends DiagTool>(tool: T, outcome: DiagOutcome<T>) => {
      // The result stays in the card, so only a failure is announced.
      if (!outcome.ok) toast.error(t(`${K}.toast.failed`), { description: t(`${K}.errors.${outcome.error}`) });
    },
    [t],
  );
}

function HostField({
  id,
  value,
  onChange,
  label,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  label: string;
  disabled: boolean;
}) {
  return (
    <div className={FIELD}>
      <Label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-invalid={!validHost(value) || undefined}
        className="font-mono"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
    </div>
  );
}

function CountField({
  id,
  value,
  onChange,
  label,
  max,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  label: string;
  max: number;
  disabled: boolean;
}) {
  return (
    <div className={FIELD_NARROW}>
      <Label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="tabular-nums"
      />
    </div>
  );
}

function PingCard({ diag }: { diag: Diag }) {
  const { t, i18n } = useTranslation("common");
  const announce = useAnnounce();
  const [host, setHost] = React.useState("1.1.1.1");
  const [count, setCount] = React.useState("4");
  const busy = diag.running !== null;
  const r: PingResult | undefined = diag.results.ping;
  const nf = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const ms = (v: number | null) => (v === null ? "—" : `${nf.format(v)} ms`);

  const run = async () => {
    const n = clampInt(count, 1, 10, 4);
    setCount(String(n));
    announce("ping", await diag.run("ping", { host: host.trim(), count: n }));
  };

  return (
    <ToolCard
      tool="ping"
      diag={diag}
      canRun={validHost(host)}
      onRun={() => void run()}
      fields={
        <>
          <HostField id="diag-ping-host" label={t(`${K}.host`)} value={host} onChange={setHost} disabled={busy} />
          <CountField id="diag-ping-count" label={t(`${K}.ping.count`)} value={count} onChange={setCount} max={10} disabled={busy} />
        </>
      }
    >
      {r ? (
        <>
          <div>
            {r.received === 0 ? (
              <Badge variant="destructive">
                <CircleSlashIcon className="size-3" aria-hidden />
                {t(`${K}.ping.no_reply`)}
              </Badge>
            ) : r.received < r.sent ? (
              <Badge variant="warning">
                <TriangleAlertIcon className="size-3" aria-hidden />
                {t(`${K}.ping.some_lost`)}
              </Badge>
            ) : (
              <Badge variant="success">
                <CheckCircle2Icon className="size-3" aria-hidden />
                {t(`${K}.ping.all_replied`)}
              </Badge>
            )}
          </div>
          <div className={ROWS}>
            <Row label={t(`${K}.host`)} value={r.host} mono />
            <Row label={t(`${K}.ping.replies`)} value={t(`${K}.ping.replies_value`, { received: r.received, sent: r.sent })} />
            <Row label={t(`${K}.ping.loss`)} value={`${nf.format(r.loss_pct)} %`} />
            <Row label={t(`${K}.ping.min`)} value={ms(r.min_ms)} />
            <Row label={t(`${K}.ping.avg`)} value={ms(r.avg_ms)} />
            <Row label={t(`${K}.ping.max`)} value={ms(r.max_ms)} />
          </div>
        </>
      ) : null}
    </ToolCard>
  );
}

function TraceCard({ diag }: { diag: Diag }) {
  const { t, i18n } = useTranslation("common");
  const announce = useAnnounce();
  const [host, setHost] = React.useState("1.1.1.1");
  const [hops, setHops] = React.useState("15");
  const busy = diag.running !== null;
  const r: TraceResult | undefined = diag.results.trace;
  const nf = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });

  const run = async () => {
    const n = clampInt(hops, 1, 20, 15);
    setHops(String(n));
    announce("trace", await diag.run("trace", { host: host.trim(), max_hops: n }));
  };

  return (
    <ToolCard
      tool="trace"
      diag={diag}
      hops
      canRun={validHost(host)}
      onRun={() => void run()}
      fields={
        <>
          <HostField id="diag-trace-host" label={t(`${K}.host`)} value={host} onChange={setHost} disabled={busy} />
          <CountField id="diag-trace-hops" label={t(`${K}.trace.max_hops`)} value={hops} onChange={setHops} max={20} disabled={busy} />
        </>
      }
    >
      {r ? (
        <>
          <div>
            {r.reached ? (
              <Badge variant="success">
                <CheckCircle2Icon className="size-3" aria-hidden />
                {t(`${K}.trace.reached`)}
              </Badge>
            ) : (
              <Badge variant="warning">
                <TriangleAlertIcon className="size-3" aria-hidden />
                {t(`${K}.trace.not_reached`)}
              </Badge>
            )}
          </div>
          {r.hops.length === 0 ? (
            <p className={EMPTY}>{t(`${K}.trace.no_hops`)}</p>
          ) : (
            <ol className={ROWS} aria-label={t(`${K}.trace.hops_label`)}>
              {r.hops.map((h) => (
                <li key={h.ttl} className={HOP}>
                  <span className={HOP_TTL}>{h.ttl}</span>
                  {h.addr ? (
                    <span className={cn(ROW_VALUE_MONO, "text-left")} title={h.addr}>
                      {h.addr}
                    </span>
                  ) : (
                    <span className={ROW_MUTED}>{t(`${K}.trace.no_reply`)}</span>
                  )}
                  <span className={h.ms === null ? ROW_MUTED : ROW_VALUE}>
                    {h.ms === null ? "—" : `${nf.format(h.ms)} ms`}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </>
      ) : null}
    </ToolCard>
  );
}

function DnsCard({ diag }: { diag: Diag }) {
  const { t } = useTranslation("common");
  const announce = useAnnounce();
  const [name, setName] = React.useState("google.com");
  const [server, setServer] = React.useState("");
  const busy = diag.running !== null;
  const r: DnsResult | undefined = diag.results.dns;
  const serverOk = server.trim() === "" || validHost(server);

  const run = async () => {
    const s = server.trim();
    announce("dns", await diag.run("dns", s ? { name: name.trim(), server: s } : { name: name.trim() }));
  };

  return (
    <ToolCard
      tool="dns"
      diag={diag}
      canRun={validHost(name) && serverOk}
      onRun={() => void run()}
      fields={
        <>
          <HostField id="diag-dns-name" label={t(`${K}.dns.name`)} value={name} onChange={setName} disabled={busy} />
          <div className={FIELD}>
            <Label htmlFor="diag-dns-server" className={FIELD_LABEL}>
              {t(`${K}.dns.server`)}
            </Label>
            <Input
              id="diag-dns-server"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder={t(`${K}.dns.server_default`)}
              disabled={busy}
              aria-invalid={!serverOk || undefined}
              className="font-mono placeholder:font-sans"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>
        </>
      }
    >
      {r ? (
        <>
          <div>
            {r.addresses.length > 0 ? (
              <Badge variant="success">
                <CheckCircle2Icon className="size-3" aria-hidden />
                {t(`${K}.dns.resolved`)}
              </Badge>
            ) : (
              <Badge variant="warning">
                <SearchXIcon className="size-3" aria-hidden />
                {t(`${K}.dns.no_addresses`)}
              </Badge>
            )}
          </div>
          <div className={ROWS}>
            <Row label={t(`${K}.dns.name`)} value={r.name} mono />
            {r.server ? (
              <Row label={t(`${K}.dns.server`)} value={r.server} mono />
            ) : (
              <Row label={t(`${K}.dns.server`)} value={t(`${K}.dns.server_default`)} muted />
            )}
            {r.addresses.map((a) => (
              <Row key={a} label={a.includes(":") ? "IPv6" : "IPv4"} value={a} mono />
            ))}
          </div>
        </>
      ) : null}
    </ToolCard>
  );
}

function MtuCard({ diag }: { diag: Diag }) {
  const { t, i18n } = useTranslation("common");
  const announce = useAnnounce();
  const [host, setHost] = React.useState("1.1.1.1");
  const busy = diag.running !== null;
  const r: MtuResult | undefined = diag.results.mtu;
  const nf = new Intl.NumberFormat(i18n.language);

  const run = async () => {
    announce("mtu", await diag.run("mtu", { host: host.trim() }));
  };

  return (
    <ToolCard
      tool="mtu"
      diag={diag}
      canRun={validHost(host)}
      onRun={() => void run()}
      fields={<HostField id="diag-mtu-host" label={t(`${K}.host`)} value={host} onChange={setHost} disabled={busy} />}
    >
      {r ? (
        <>
          <div>
            {r.mtu === null ? (
              <Badge variant="warning">
                <TriangleAlertIcon className="size-3" aria-hidden />
                {t(`${K}.mtu.unknown`)}
              </Badge>
            ) : (
              <Badge variant="success">
                <CheckCircle2Icon className="size-3" aria-hidden />
                {t(`${K}.mtu.measured`)}
              </Badge>
            )}
          </div>
          <div className={ROWS}>
            <Row label={t(`${K}.host`)} value={r.host} mono />
            {r.mtu === null ? (
              <Row label={t(`${K}.mtu.largest`)} value="—" muted />
            ) : (
              <Row label={t(`${K}.mtu.largest`)} value={t(`${K}.mtu.bytes`, { n: nf.format(r.mtu) })} />
            )}
          </div>
        </>
      ) : null}
    </ToolCard>
  );
}

export default function NetworkDiagnostics() {
  const { t } = useTranslation("common");
  const diag = useNetworkDiagnostics();
  return (
    <motion.div className={PAGE_ROOT} variants={staggerContainer} initial="hidden" animate="visible">
      <motion.div variants={staggerItem}>
        <MonitoringPageHeader title={t(`${K}.page.title`)} description={t(`${K}.page.description`)} />
      </motion.div>
      <motion.div className={CARD_GRID} variants={staggerContainer}>
        <motion.div variants={staggerItem} className={THROTTLE.SPAN}>
          <ThrottleCard otherRunning={diag.running !== null} />
        </motion.div>
        <motion.div variants={staggerItem}>
          <PingCard diag={diag} />
        </motion.div>
        <motion.div variants={staggerItem}>
          <TraceCard diag={diag} />
        </motion.div>
        <motion.div variants={staggerItem}>
          <DnsCard diag={diag} />
        </motion.div>
        <motion.div variants={staggerItem}>
          <MtuCard diag={diag} />
        </motion.div>
      </motion.div>
    </motion.div>
  );
}
