"use client";

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { Tag } from "@/components/ui/tag";
import { downloadLayers, type LinkSnapshot, type StreamTally } from "@/hooks/use-link-check";
import type { UseSpeedtestReturn } from "@/hooks/use-speedtest";

import {
  CARD_CONTENT,
  CARD_DESCRIPTION,
  CARD_HEADER,
  CARD_TITLE,
  GLYPH,
  HERO_SHELL,
  KEY_LABEL,
  STREAMS,
} from "./shapes";

const MAX_STREAMS = 4;

/** bytes/s to a short Mbps figure. */
export function mbps(bytesPerSec: number): string {
  const v = (bytesPerSec * 8) / 1_000_000;
  return v >= 100 ? v.toFixed(0) : v.toFixed(1);
}

function Tally({
  label,
  tally,
  emptyText,
}: {
  label: string;
  tally: StreamTally;
  emptyText: string;
}) {
  const { t } = useTranslation("cellular");
  const total = tally.reduce((a, b) => a + b, 0);
  return (
    <div className={STREAMS.TALLY}>
      <div className={STREAMS.TALLY_HEAD}>
        <span className={KEY_LABEL}>{label}</span>
        <span className="text-xs text-on-surface-variant tabular-nums">
          {t("link_check.streams.samples", { count: total })}
        </span>
      </div>
      {total === 0 ? (
        <p className={STREAMS.TALLY_EMPTY}>{emptyText}</p>
      ) : (
        <div className="flex flex-col gap-[0.25rem]">
          {tally.map((n, i) => {
            const pct = Math.round((n / total) * 100);
            return (
              <div key={i} className={STREAMS.TALLY_ROW}>
                <span className={STREAMS.TALLY_KEY} aria-hidden>
                  {i + 1}
                </span>
                <div className={STREAMS.TALLY_TRACK} aria-hidden>
                  {n > 0 ? <div className={STREAMS.TALLY_FILL} style={{ width: `${Math.max(pct, 3)}%` }} /> : null}
                </div>
                <span className={STREAMS.TALLY_VALUE}>
                  <span className="sr-only">{t("link_check.streams.row_aria", { n: i + 1 })} </span>
                  {pct}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function StreamsCard({
  snapshot,
  session,
  load,
  onReset,
  onLoadStart,
  speedtest,
}: {
  snapshot: LinkSnapshot;
  session: StreamTally;
  load: StreamTally;
  onReset: () => void;
  onLoadStart: () => void;
  speedtest: UseSpeedtestReturn;
}) {
  const { t } = useTranslation("cellular");
  const { phase, result, isRunning, isAvailable, start } = speedtest;
  const layers = downloadLayers(snapshot);
  const tech = snapshot.rat === "LTE" ? "lte" : "nr";

  // Toasts only for a run this page started (arm guard), with a deterministic id.
  const armedRef = useRef(false);
  useEffect(() => {
    if (!armedRef.current) return;
    if (phase === "complete" && result) {
      armedRef.current = false;
      toast.success(
        t("link_check.load.toast_done", { down: mbps(result.download.bandwidth), up: mbps(result.upload.bandwidth) }),
        { id: `link-check-load-${result.timestamp}` },
      );
    } else if (phase === "error") {
      armedRef.current = false;
      toast.error(t("link_check.load.toast_failed"), { id: "link-check-load-error" });
    }
  }, [phase, result, t]);

  const runLoad = async () => {
    armedRef.current = true;
    onLoadStart();
    await start();
  };

  const status = isRunning ? (
    <span className="inline-flex items-center gap-2">
      <MaterialSymbol name="progress_activity" size={GLYPH.INLINE} className="shrink-0 motion-safe:animate-spin" />
      {t(`link_check.load.phase.${phase}`)}
    </span>
  ) : isAvailable === false ? (
    t("link_check.load.unavailable")
  ) : phase === "complete" && result ? (
    <span className="tabular-nums">
      {t("link_check.load.result", { down: mbps(result.download.bandwidth), up: mbps(result.upload.bandwidth) })}
    </span>
  ) : (
    t("link_check.load.cost")
  );

  return (
    <Card className={HERO_SHELL}>
      <CardHeader className={CARD_HEADER}>
        <CardTitle className={CARD_TITLE}>{t("link_check.streams.title")}</CardTitle>
        <CardDescription className={CARD_DESCRIPTION}>{t("link_check.streams.description")}</CardDescription>
      </CardHeader>

      <CardContent className={CARD_CONTENT}>
        <div className="flex flex-col gap-2">
          <div className={STREAMS.READOUT}>
            <span className={STREAMS.NUMERAL}>{layers ? layers.dl : "—"}</span>
            {layers ? <span className={STREAMS.OF}>{t("link_check.streams.of", { max: MAX_STREAMS })}</span> : null}
            <Tag variant={tech} className="mb-1.5 ml-auto">
              {t(`link_check.tech.${tech}`)}
            </Tag>
          </div>
          <p className={STREAMS.CAPTION}>
            {layers ? t("link_check.streams.upload", { count: layers.ul }) : t("link_check.streams.idle")}
          </p>
        </div>

        <div className={STREAMS.TALLIES}>
          <Tally
            label={t("link_check.streams.session")}
            tally={session}
            emptyText={t("link_check.streams.empty_session")}
          />
          <Tally label={t("link_check.streams.load")} tally={load} emptyText={t("link_check.streams.empty_load")} />
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className={STREAMS.NOTE}>{t("link_check.streams.note")}</p>
          <Button type="button" variant="ghost" size="sm" onClick={onReset} className="shrink-0">
            <MaterialSymbol name="restart_alt" size={GLYPH.INLINE} />
            {t("link_check.streams.reset")}
          </Button>
        </div>
      </CardContent>

      <CardFoot
        className="pt-0"
        status={status}
        actions={
          <Button
            type="button"
            size="action"
            disabled={isRunning || isAvailable !== true}
            onClick={() => void runLoad()}
          >
            <MaterialSymbol
              name={isRunning ? "progress_activity" : "speed"}
              size={GLYPH.ACTION}
              className={isRunning ? "motion-safe:animate-spin" : undefined}
            />
            {isRunning ? t("link_check.load.running") : t("link_check.load.run")}
          </Button>
        }
      />
    </Card>
  );
}
