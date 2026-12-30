"use client";

import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { MetricBar } from "@/components/ui/metric-bar";
import {
  leadShare,
  servingNrPci,
  type LinkBeam,
  type LinkSnapshot,
  type ShareStats,
} from "@/hooks/use-link-check";
import { cn } from "@/lib/utils";
import { RSRP_THRESHOLDS, getSignalQuality, signalToProgress } from "@/types/modem-status";

import { qualityInkClass, qualityMeterTone } from "../signal-quality-display";
import { TX_HIGH_DBM } from "./findings";
import {
  BEAM,
  CARD_CONTENT,
  CARD_DESCRIPTION,
  CARD_HEADER,
  CARD_SHELL,
  CARD_TITLE,
  GLYPH,
  KEY_LABEL,
  RADIO,
  SHARE,
} from "./shapes";

function CardHead({ section }: { section: string }) {
  const { t } = useTranslation("cellular");
  return (
    <CardHeader className={CARD_HEADER}>
      <CardTitle className={CARD_TITLE}>{t(`link_check.${section}.title`)}</CardTitle>
      <CardDescription className={CARD_DESCRIPTION}>{t(`link_check.${section}.description`)}</CardDescription>
    </CardHeader>
  );
}

// Cell share -------------------------------------------------------------------------

export function ShareCard({ snapshot, loadShare }: { snapshot: LinkSnapshot; loadShare: ShareStats }) {
  const { t } = useTranslation("cellular");
  // NR first: it carries the download whenever 5G is up.
  const rows = [...snapshot.share].sort((a, b) => (a.tech === b.tech ? 0 : a.tech === "NR" ? -1 : 1));
  const lead = leadShare(snapshot);
  const leadTech = rows[0]?.tech === "NR" ? "nr" : "lte";
  const avg = loadShare.n > 0 ? Math.round(loadShare.sum / loadShare.n) : null;

  return (
    <Card className={CARD_SHELL}>
      <CardHead section="share" />
      <CardContent className={CARD_CONTENT}>
        <div className="flex flex-col gap-2">
          <div className={SHARE.READOUT}>
            <span className={SHARE.NUMERAL}>{lead ?? "—"}</span>
            {lead !== null ? <span className={SHARE.UNIT}>%</span> : null}
          </div>
          <p className={SHARE.CAPTION}>
            {lead === null ? t("link_check.share.none") : t(`link_check.share.lead_${leadTech}`)}
          </p>
        </div>

        {rows.length > 0 ? (
          <div className={SHARE.STACK}>
            {rows.map((r, i) => {
              const pct = Math.min(Math.max(r.share_pct, 0), 100);
              return (
                <div key={`${r.tech}-${r.arfcn}-${i}`} className={SHARE.ROW}>
                  <span className={SHARE.NAME}>
                    <span className={cn("shrink-0 text-[13px]/5 font-semibold", r.tech === "NR" ? "text-primary-on-surface" : "text-lte-on-surface")}>
                      {t(`link_check.tech.${r.tech === "NR" ? "nr" : "lte"}`)}
                    </span>
                    <span className={SHARE.CHANNEL}>{r.arfcn}</span>
                  </span>
                  <div className={SHARE.TRACK} aria-hidden>
                    {pct > 0 ? (
                      <div className={r.tech === "NR" ? SHARE.FILL_NR : SHARE.FILL_LTE} style={{ width: `${Math.max(pct, 3)}%` }} />
                    ) : null}
                  </div>
                  <span className={SHARE.VALUE}>
                    <span className="sr-only">{t("link_check.share.row_aria", { arfcn: r.arfcn })} </span>
                    {r.share_pct}%
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}

        <div className={SHARE.TILE}>
          <div className={SHARE.TILE_HEAD}>
            <span className={KEY_LABEL}>{t("link_check.share.load")}</span>
            <span className="text-xs text-on-surface-variant tabular-nums">
              {t("link_check.streams.samples", { count: loadShare.n })}
            </span>
          </div>
          {loadShare.n === 0 ? (
            <p className={SHARE.TILE_EMPTY}>{t("link_check.streams.empty_load")}</p>
          ) : (
            <div className={SHARE.TILE_FIGURES}>
              <div className={SHARE.TILE_FIGURE}>
                <span className="text-xs text-on-surface-variant">{t("link_check.share.avg")}</span>
                <span className={SHARE.TILE_VALUE}>{avg}%</span>
              </div>
              <div className={SHARE.TILE_FIGURE}>
                <span className="text-xs text-on-surface-variant">{t("link_check.share.min")}</span>
                <span className={SHARE.TILE_VALUE}>{loadShare.min}%</span>
              </div>
            </div>
          )}
        </div>
        <p className="text-xs text-on-surface-variant text-pretty">{t("link_check.share.note")}</p>
      </CardContent>
    </Card>
  );
}

// 5G beams ---------------------------------------------------------------------------

function RsrpLane({ rsrp }: { rsrp: number }) {
  const { t } = useTranslation("cellular");
  const quality = getSignalQuality(rsrp, RSRP_THRESHOLDS);
  const tone = qualityMeterTone(quality);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className={cn("text-right text-[13px]/5 font-semibold tabular-nums", qualityInkClass(quality))}>
        {rsrp} dBm<span className="sr-only"> {t(`antenna_alignment.quality.${quality}`)}</span>
      </span>
      <div className="flex h-2 items-center" aria-hidden>
        <MetricBar
          value={tone === null ? null : signalToProgress(rsrp, RSRP_THRESHOLDS)}
          max={100}
          warnAt={101}
          dangerAt={101}
          colorOverride={tone}
          track="surface-container-high"
        />
      </div>
    </div>
  );
}

/** The strongest beam per cell, strongest cell first. */
function bestBeamPerCell(beams: LinkBeam[]): LinkBeam[] {
  const best = new Map<number, LinkBeam>();
  for (const b of beams) {
    const cur = best.get(b.pci);
    if (!cur || b.rsrp > cur.rsrp) best.set(b.pci, b);
  }
  return [...best.values()].sort((a, b) => b.rsrp - a.rsrp);
}

export function BeamsCard({
  snapshot,
  changes,
  onResetChanges,
}: {
  snapshot: LinkSnapshot;
  changes: number;
  onResetChanges: () => void;
}) {
  const { t } = useTranslation("cellular");
  const pci = servingNrPci(snapshot);
  const serving = pci === null ? null : (snapshot.beams.find((b) => b.pci === pci) ?? null);
  const others = bestBeamPerCell(snapshot.beams.filter((b) => b.pci !== pci));
  const servingQuality = serving ? getSignalQuality(serving.rsrp, RSRP_THRESHOLDS) : "none";
  const servingTone = qualityMeterTone(servingQuality);

  return (
    <Card className={CARD_SHELL}>
      <CardHead section="beams" />
      <CardContent className={CARD_CONTENT}>
        <div className={BEAM.HERO}>
          <div className="flex flex-col gap-2">
            <span className={KEY_LABEL}>{t("link_check.beams.serving")}</span>
            <div className={BEAM.READOUT}>
              <span className={BEAM.NUMERAL}>{serving ? serving.beam : "—"}</span>
              {serving ? <span className={BEAM.OF}>{t("link_check.beams.pci", { pci: serving.pci })}</span> : null}
            </div>
          </div>
          {serving ? (
            <div className={BEAM.SIGNAL}>
              <div className={BEAM.SIGNAL_HEAD}>
                <span className={KEY_LABEL}>{t("link_check.metric.rsrp")}</span>
                <span className={cn(BEAM.SIGNAL_VALUE, qualityInkClass(servingQuality))}>
                  {serving.rsrp} dBm
                  <span className="sr-only"> {t(`antenna_alignment.quality.${servingQuality}`)}</span>
                </span>
              </div>
              <div className="flex h-2 items-center" aria-hidden>
                <MetricBar
                  value={servingTone === null ? null : signalToProgress(serving.rsrp, RSRP_THRESHOLDS)}
                  max={100}
                  warnAt={101}
                  dangerAt={101}
                  colorOverride={servingTone}
                  track="surface-container-high"
                />
              </div>
            </div>
          ) : null}
        </div>
        {!serving ? <p className={BEAM.EMPTY}>{t("link_check.beams.no_serving")}</p> : null}

        <div className={BEAM.CHANGES}>
          <span className={BEAM.CHANGES_KEY}>{t("link_check.beams.changes")}</span>
          <span className="flex items-center gap-1">
            <span className={BEAM.CHANGES_VALUE}>{changes}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onResetChanges}
              aria-label={t("link_check.beams.reset_changes")}
            >
              <MaterialSymbol name="restart_alt" size={GLYPH.INLINE} />
            </Button>
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <span className={KEY_LABEL}>{t("link_check.beams.others")}</span>
          {others.length === 0 ? (
            <p className={BEAM.EMPTY}>{t("link_check.beams.no_others")}</p>
          ) : (
            <div className={BEAM.STACK}>
              {others.map((b) => (
                <div key={b.pci} className={BEAM.ROW}>
                  <span className={BEAM.ROW_NAME}>{t("link_check.beams.cell", { pci: b.pci, beam: b.beam })}</span>
                  <RsrpLane rsrp={b.rsrp} />
                </div>
              ))}
            </div>
          )}
        </div>
        <p className="text-xs text-on-surface-variant text-pretty">{t("link_check.beams.note")}</p>
      </CardContent>
    </Card>
  );
}

// Modulation and transmit power ------------------------------------------------------

type McsLevel = "basic" | "medium" | "high";
function mcsLevel(mcs: number): McsLevel {
  if (mcs >= 20) return "high";
  if (mcs >= 10) return "medium";
  return "basic";
}

export function RadioCard({ snapshot }: { snapshot: LinkSnapshot }) {
  const { t } = useTranslation("cellular");
  const { mcs, tx_dbm } = snapshot;
  const mcsRows = (
    [
      ["nr_dl", mcs.nr_dl],
      ["nr_ul", mcs.nr_ul],
      ["lte_ul", mcs.lte_ul],
    ] as const
  ).filter((r): r is readonly ["nr_dl" | "nr_ul" | "lte_ul", number] => r[1] !== null);
  const txRows = (
    [
      ["lte", tx_dbm.lte],
      ["nr", tx_dbm.nr],
    ] as const
  ).filter((r): r is readonly ["lte" | "nr", number] => r[1] !== null);

  return (
    <Card className={CARD_SHELL}>
      <CardHead section="radio" />
      <CardContent className={cn(CARD_CONTENT, "gap-5")}>
        <section className={RADIO.SECTION}>
          <span className={KEY_LABEL}>{t("link_check.radio.mcs_title")}</span>
          {mcsRows.length === 0 ? (
            <p className={RADIO.NOTE}>{t("link_check.radio.not_reported")}</p>
          ) : (
            mcsRows.map(([key, v]) => (
              <div key={key} className={RADIO.ROW}>
                <span className={RADIO.KEY}>{t(`link_check.radio.mcs_${key}`)}</span>
                <span className={RADIO.VALUE}>
                  {v}
                  <span className={RADIO.VALUE_NOTE}>{t(`link_check.radio.level_${mcsLevel(v)}`)}</span>
                </span>
              </div>
            ))
          )}
          {snapshot.lte_cqi !== null ? (
            <div className={RADIO.ROW}>
              <span className={RADIO.KEY}>{t("radio_info.rows.lte_cqi")}</span>
              <span className={RADIO.VALUE}>{t("radio_info.value.cqi", { value: snapshot.lte_cqi })}</span>
            </div>
          ) : null}
          <p className={RADIO.NOTE}>{t("link_check.radio.mcs_note")}</p>
        </section>

        <section className={RADIO.SECTION}>
          <span className={KEY_LABEL}>{t("link_check.radio.tx_title")}</span>
          {txRows.length === 0 ? (
            <p className={RADIO.NOTE}>{t("link_check.radio.not_reported")}</p>
          ) : (
            txRows.map(([key, v]) => (
              <div key={key} className={RADIO.ROW}>
                <span className={RADIO.KEY}>{t(`link_check.tech.${key}`)}</span>
                <span className={RADIO.VALUE}>
                  {v >= TX_HIGH_DBM ? (
                    <Badge variant="warning">
                      <MaterialSymbol name="bolt" size={GLYPH.CHIP} filled />
                      {t("link_check.radio.full_power")}
                    </Badge>
                  ) : null}
                  {v} dBm
                </span>
              </div>
            ))
          )}
          <p className={RADIO.NOTE}>{t("link_check.radio.tx_note")}</p>
        </section>

        <section className={RADIO.SECTION}>
          <span className={KEY_LABEL}>{t("link_check.radio.pathloss_title")}</span>
          {snapshot.pathloss_db !== null ? (
            <div className={RADIO.ROW}>
              <span className={RADIO.KEY}>{t("link_check.tech.nr")}</span>
              <span className={RADIO.VALUE}>{snapshot.pathloss_db} dB</span>
            </div>
          ) : (
            <p className={RADIO.NOTE}>
              {t(
                `link_check.radio.pathloss_${
                  snapshot.pathloss === "unchecked" ? "unchecked" : snapshot.rat === "NSA" ? "none" : "mode"
                }`,
              )}
            </p>
          )}
          <p className={RADIO.NOTE}>{t("link_check.radio.pathloss_note")}</p>
        </section>
      </CardContent>
    </Card>
  );
}
