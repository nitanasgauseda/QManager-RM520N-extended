"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  CircleHelpIcon,
  CircleSlashIcon,
  Loader2Icon,
  PlayIcon,
  SquareIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { Skeleton } from "@/components/ui/skeleton";
import { useThrottleCheck, type ThrottleProgress } from "@/hooks/use-throttle-check";
import {
  judgeCap,
  judgePlan,
  judgeVideo,
  median,
  speeds,
  type ThrottleEntry,
  type Verdict,
} from "@/lib/throttle-check";
import { cn } from "@/lib/utils";

import { BODY, CARD, CARD_DESC, CARD_TITLE, EMPTY, PAD, THROTTLE } from "./shapes";

// "Is my line slowed?" — measured by this page. Verify on the Traffic Engine page answers another question:
// does the bypass help. See docs/reference/throttle-check.md.

const K = "netDiagnostics.throttle";
const GIB = 1024 ** 3;

type Figure = { label: string; value: string } | null;

function VerdictBadge({ verdict, kind }: { verdict: Verdict; kind: "video" | "cap" | "plan" }) {
  const { t } = useTranslation("common");
  if (verdict === "yes") {
    return (
      <Badge variant="warning">
        <TriangleAlertIcon className="size-3" aria-hidden />
        {t(`${K}.verdict.${kind}_yes`)}
      </Badge>
    );
  }
  if (verdict === "no") {
    return (
      <Badge variant="success">
        <CheckCircle2Icon className="size-3" aria-hidden />
        {t(`${K}.verdict.${kind}_no`)}
      </Badge>
    );
  }
  return (
    <Badge variant="muted">
      {verdict === "unclear" ? <CircleHelpIcon className="size-3" aria-hidden /> : <CircleSlashIcon className="size-3" aria-hidden />}
      {t(`${K}.verdict.${verdict}`)}
    </Badge>
  );
}

function Question({
  kind,
  verdict,
  why,
  figures,
  children,
}: {
  kind: "video" | "cap" | "plan";
  verdict: Verdict;
  why: string;
  figures: Figure[];
  children?: React.ReactNode;
}) {
  const { t } = useTranslation("common");
  const shown = figures.filter((f) => f !== null);
  return (
    <section className={THROTTLE.BLOCK}>
      <div className={THROTTLE.HEAD}>
        <h3 className={THROTTLE.QUESTION}>{t(`${K}.q.${kind}`)}</h3>
        <VerdictBadge verdict={verdict} kind={kind} />
      </div>
      <p className={THROTTLE.WHY}>{why}</p>
      {shown.length > 0 ? (
        <dl className={THROTTLE.FIGURES}>
          {shown.map((f, i) => (
            <div key={i} className={THROTTLE.FIGURE}>
              <dt className={THROTTLE.FIGURE_LABEL}>{f.label}</dt>
              <dd className={THROTTLE.FIGURE_VALUE}>{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {children}
    </section>
  );
}

function useFormat() {
  const { i18n } = useTranslation("common");
  return React.useMemo(() => {
    const whole = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 });
    const fine = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
    const num = (v: number) => (v >= 100 ? whole : fine).format(v);
    return {
      num,
      whole: (v: number) => whole.format(v),
      mbps: (v: number) => `${num(v)} Mbps`,
      when: (t: number) =>
        new Date(t * 1000).toLocaleString(i18n.language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    };
  }, [i18n.language]);
}

function Result({ entry, all }: { entry: ThrottleEntry; all: ThrottleEntry[] }) {
  const { t } = useTranslation("common");
  const f = useFormat();
  const video = judgeVideo(entry);
  const cap = judgeCap(entry);
  const plan = judgePlan(entry, all);
  const why = (kind: "video" | "cap" | "plan", reason: string) =>
    t(`${K}.${reason === "no_neutral" || reason === "off_path" ? "shared" : kind}.${reason}`);
  const row = (key: string, value: number | null): Figure => (value === null ? null : { label: t(`${K}.row.${key}`), value: f.mbps(value) });
  const runs = (s: "n" | "v") => speeds(entry, s).map(f.num).join(" / ");
  const each = (s: "n" | "v", key: string, mid: number | null): Figure[] =>
    mid === null
      ? []
      : [
          { label: t(`${K}.row.${key}`), value: f.mbps(mid) },
          { label: t(`${K}.row.runs`), value: runs(s) },
        ];

  return (
    <div className={THROTTLE.GRID}>
      <Question
        kind="video"
        verdict={video.verdict}
        why={why("video", video.reason)}
        figures={[
          ...each("v", "video", video.video),
          ...each("n", "neutral", video.neutral),
          video.ratio === null ? null : { label: t(`${K}.row.gap`), value: `${f.num(video.ratio)}×` },
        ]}
      >
        {video.verdict === "yes" ? (
          <Button asChild variant="tonal" size="sm" className="self-start">
            <Link href="/local-network/traffic-engine/">
              {t(`${K}.open_engine`)}
              <ArrowRightIcon className="size-4" aria-hidden />
            </Link>
          </Button>
        ) : null}
      </Question>
      <Question
        kind="cap"
        verdict={cap.verdict}
        why={why("cap", cap.reason)}
        figures={[
          cap.low === null || cap.high === null
            ? null
            : { label: t(`${K}.row.range`), value: `${f.num(cap.low)} – ${f.mbps(cap.high)}` },
          row("ambr", entry.ambr_mbps),
          row("best", entry.best?.mbps ?? null),
          row("radio", entry.radio_mbps),
          row("lan", entry.lan_mbps),
        ]}
      />
      <Question
        kind="plan"
        verdict={plan.verdict}
        why={why("plan", plan.reason)}
        figures={[
          entry.plan
            ? {
                label: t(`${K}.row.plan`),
                value: t(`${K}.row.plan_value`, {
                  used: f.num(entry.plan.used_bytes / GIB),
                  limit: f.num(entry.plan.limit_bytes / GIB),
                }),
              }
            : null,
          row("before", plan.before),
          row("after", plan.after),
          entry.plan ? row("now", plan.now) : null,
        ]}
      />
    </div>
  );
}

function Progress({ p }: { p: ThrottleProgress }) {
  const { t } = useTranslation("common");
  const f = useFormat();
  const latest = [
    p.video === null ? null : `${t(`${K}.row.video`)}: ${f.mbps(p.video)}`,
    p.neutral === null ? null : `${t(`${K}.row.neutral`)}: ${f.mbps(p.neutral)}`,
  ].filter((x) => x !== null);
  return (
    <div className={THROTTLE.PROGRESS}>
      <Loader2Icon className="text-primary-on-surface size-5 flex-none motion-safe:animate-spin" aria-hidden />
      <div className={THROTTLE.PROGRESS_TEXT}>
        <span className="font-semibold" role="status">
          {t(`${K}.progress.${p.phase}`, { step: p.step, total: p.total })}
        </span>
        <span className={THROTTLE.WHY}>{t(`${K}.progress.keep_open`)}</span>
        {latest.map((x) => (
          <span key={x} className="text-[0.8125rem] tabular-nums">
            {x}
          </span>
        ))}
      </div>
      <div className={THROTTLE.DOTS} aria-hidden>
        {Array.from({ length: p.total }, (_, i) => (
          <span key={i} className={cn(THROTTLE.DOT, i < p.step ? "bg-primary" : "bg-surface-container-high")} />
        ))}
      </div>
    </div>
  );
}

function History({ all, active, onPick }: { all: ThrottleEntry[]; active: number; onPick: (t: number) => void }) {
  const { t } = useTranslation("common");
  const f = useFormat();
  const cell = (v: number | null) => (v === null ? "—" : f.num(v));
  return (
    <div className={THROTTLE.HISTORY}>
      <h3 className={cn(THROTTLE.QUESTION, "pb-1")}>{t(`${K}.history.title`)}</h3>
      <div className={cn(THROTTLE.HISTORY_ROW, THROTTLE.HISTORY_HEAD)} aria-hidden>
        <span>{t(`${K}.history.when`)}</span>
        <span className="text-right">{t(`${K}.row.video`)}</span>
        <span className="text-right">{t(`${K}.row.neutral`)}</span>
      </div>
      {all.map((e) => {
        const v = cell(median(speeds(e, "v")));
        const n = cell(median(speeds(e, "n")));
        const on = e.t === active;
        return (
          <button
            key={e.t}
            type="button"
            aria-pressed={on}
            aria-label={`${t(`${K}.history.show`, { when: f.when(e.t) })}. ${t(`${K}.row.video`)}: ${v}. ${t(`${K}.row.neutral`)}: ${n}.`}
            onClick={() => onPick(e.t)}
            className={cn(THROTTLE.HISTORY_ROW, THROTTLE.HISTORY_ITEM, on ? THROTTLE.HISTORY_ON : THROTTLE.HISTORY_OFF)}
          >
            <span>{f.when(e.t)}</span>
            <span className="text-right">{v}</span>
            <span className="text-right">{n}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ThrottleCard({ otherRunning }: { otherRunning: boolean }) {
  const { t } = useTranslation("common");
  const f = useFormat();
  const { history, loadFailed, progress, reload, run, stop } = useThrottleCheck();
  const [picked, setPicked] = React.useState<number | null>(null);
  const all = history ?? [];
  const entry = all.find((e) => e.t === picked) ?? all[0];

  const start = async () => {
    setPicked(null);
    const r = await run();
    // The result stays in the card, so only an end without one is announced.
    if (r.ok) return;
    if (r.error === "stopped") toast.success(t(`${K}.toast.stopped`));
    else toast.error(t(`${K}.toast.not_started`), { description: t(`${K}.errors.${r.error}`) });
  };

  const used = entry ? entry.runs.reduce((a, r) => a + r.bytes, 0) / 1e6 : 0;
  const status = progress
    ? null
    : otherRunning
      ? t("netDiagnostics.other_running")
      : `${t(`${K}.cost`)}${entry ? ` ${t(`${K}.used`, { mb: f.whole(used) })}` : ""}`;

  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className={CARD_TITLE}>{t(`${K}.title`)}</CardTitle>
        <CardDescription className={CARD_DESC}>{t(`${K}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(PAD, BODY)}>
        {progress ? (
          <Progress p={progress} />
        ) : entry ? (
          <>
            <Result entry={entry} all={all} />
            <p className={EMPTY}>{t(`${K}.causes`)}</p>
          </>
        ) : loadFailed ? (
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant="destructive" className="whitespace-normal">
              <AlertCircleIcon className="size-3" aria-hidden />
              {t(`${K}.load_failed`)}
            </Badge>
            <Button type="button" variant="tonal-neutral" size="sm" onClick={() => void reload()}>
              {t(`${K}.retry`)}
            </Button>
          </div>
        ) : history === null ? (
          <Skeleton className={THROTTLE.SKELETON} />
        ) : (
          <p className={EMPTY}>{t("netDiagnostics.empty")}</p>
        )}
        {!progress && all.length > 1 && entry ? <History all={all} active={entry.t} onPick={setPicked} /> : null}
        <CardFoot
          status={status}
          liveStatus={false}
          actions={
            progress ? (
              <Button type="button" variant="tonal-neutral" onClick={stop} disabled={progress.phase === "save"}>
                <SquareIcon className="size-4" aria-hidden />
                {t(`${K}.stop`)}
              </Button>
            ) : (
              <Button type="button" onClick={() => void start()} disabled={otherRunning}>
                <PlayIcon className="size-4" aria-hidden />
                {t(entry ? `${K}.again` : `${K}.test`)}
              </Button>
            )
          }
        />
      </CardContent>
    </Card>
  );
}
