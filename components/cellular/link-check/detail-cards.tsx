"use client";

import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { MetricBar } from "@/components/ui/metric-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import type { LinkPortSet, LinkSettings, LinkSnapshot } from "@/hooks/use-link-check";
import { cn } from "@/lib/utils";
import {
  ANTENNA_PORTS,
  RSRP_THRESHOLDS,
  SINR_THRESHOLDS,
  getSignalQuality,
  signalToProgress,
  type SignalThresholds,
} from "@/types/modem-status";

import { qualityInkClass, qualityMeterTone } from "../signal-quality-display";
import { portHealth, type Finding, type PortHealth } from "./findings";
import {
  CARD_CONTENT,
  CARD_DESCRIPTION,
  CARD_HEADER,
  CARD_SHELL,
  CARD_TITLE,
  CARRIER,
  FINDING,
  FINDING_GLYPH,
  FINDING_VARIANT,
  GLYPH,
  PORTS,
  SETTING,
  SKELETON,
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

// Antennas -------------------------------------------------------------------------

function PortMetric({
  label,
  value,
  unit,
  thresholds,
  index,
}: {
  label: string;
  value: number | null;
  unit: string;
  thresholds: SignalThresholds;
  index: number;
}) {
  const { t } = useTranslation("cellular");
  const quality = getSignalQuality(value, thresholds);
  const tone = qualityMeterTone(quality);
  const reading = tone === null ? null : value;
  return (
    <div className={PORTS.METRIC}>
      <div className={PORTS.METRIC_HEAD}>
        <span className="text-xs font-semibold uppercase tracking-[0.09em] text-on-surface-variant">{label}</span>
        {reading === null ? (
          <span className={cn(PORTS.VALUE, "min-w-0 shrink truncate text-on-surface-variant")}>
            {t("link_check.antennas.not_reported")}
          </span>
        ) : (
          <span className={cn(PORTS.VALUE, qualityInkClass(quality))}>
            {reading} {unit}
            <span className="sr-only"> {t(`antenna_alignment.quality.${quality}`)}</span>
          </span>
        )}
      </div>
      <div className={PORTS.LANE} aria-hidden>
        <MetricBar
          value={reading === null ? null : signalToProgress(reading, thresholds)}
          max={100}
          warnAt={101}
          dangerAt={101}
          colorOverride={tone}
          track="surface-container-high"
          index={index}
        />
      </div>
    </div>
  );
}

function HealthBadge({ health }: { health: PortHealth }) {
  const { t } = useTranslation("cellular");
  if (health === "weak") {
    return (
      <Badge variant="warning" className="min-w-0">
        <MaterialSymbol name="warning" size={GLYPH.CHIP} filled />
        <span className="min-w-0 truncate">{t("link_check.antennas.weak")}</span>
      </Badge>
    );
  }
  if (health === "silent") {
    return (
      <Badge variant="warning" className="min-w-0">
        <MaterialSymbol name="do_not_disturb_on" size={GLYPH.CHIP} filled />
        <span className="min-w-0 truncate">{t("link_check.antennas.silent")}</span>
      </Badge>
    );
  }
  return null;
}

function PortSection({
  tech,
  ports,
  silentIsNormal,
  note,
}: {
  tech: "nr" | "lte";
  ports: LinkPortSet;
  silentIsNormal: boolean;
  note?: string;
}) {
  const { t } = useTranslation("cellular");
  const health = portHealth(ports.rsrp, silentIsNormal);
  return (
    <section className={PORTS.SECTION}>
      <div className={PORTS.SECTION_HEAD}>
        <Tag variant={tech}>{t(`link_check.tech.${tech}`)}</Tag>
        {note ? <span className={PORTS.NOTE}>{note}</span> : null}
      </div>
      <div className={PORTS.STACK}>
        {ANTENNA_PORTS.map((port, i) => (
          <div key={port.rx} className={PORTS.ROW}>
            <div className={PORTS.NAME_CELL}>
              <span className={PORTS.NAME}>{port.name}</span>
              <span className={PORTS.NAME_LINE}>
                <span className={PORTS.RX}>{port.rx}</span>
                <HealthBadge health={health[i]} />
              </span>
            </div>
            <PortMetric
              label={t("link_check.metric.rsrp")}
              value={ports.rsrp?.[i] ?? null}
              unit="dBm"
              thresholds={RSRP_THRESHOLDS}
              index={0}
            />
            <PortMetric
              label={t("link_check.metric.sinr")}
              value={ports.sinr?.[i] ?? null}
              unit="dB"
              thresholds={SINR_THRESHOLDS}
              index={1}
            />
          </div>
        ))}
      </div>
    </section>
  );
}

export function AntennasCard({ snapshot }: { snapshot: LinkSnapshot }) {
  const { t } = useTranslation("cellular");
  const { rat, antennas } = snapshot;
  const showNr = rat === "NSA" || rat === "SA";
  const showLte = rat === "LTE" || rat === "NSA";
  return (
    <Card className={CARD_SHELL}>
      <CardHead section="antennas" />
      <CardContent className={cn(CARD_CONTENT, "gap-5")}>
        {showNr ? <PortSection tech="nr" ports={antennas.nr} silentIsNormal={false} /> : null}
        {showLte ? (
          <PortSection
            tech="lte"
            ports={antennas.lte}
            silentIsNormal={rat === "NSA"}
            note={rat === "NSA" ? t("link_check.antennas.nsa_note") : undefined}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

// Carriers -------------------------------------------------------------------------

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className={CARRIER.FIGURE}>
      <span className={CARRIER.FIGURE_KEY}>{label}</span>
      <span className={CARRIER.FIGURE_VALUE}>{value}</span>
    </div>
  );
}

export function CarriersCard({ snapshot }: { snapshot: LinkSnapshot }) {
  const { t } = useTranslation("cellular");
  const carriers = [...snapshot.carriers].sort((a, b) => (a.role === b.role ? 0 : a.role === "PCC" ? -1 : 1));
  const total = carriers.reduce((sum, c) => sum + (c.bw_mhz ?? 0), 0);
  const dash = "—";
  const fmt = (v: number | null, unit: string) => (v === null ? dash : `${v} ${unit}`);
  // By technology and PCI. Two channels of one tower can share a PCI: then the streams of neither are shown.
  const streams = (c: (typeof carriers)[number]) => {
    const same = snapshot.carrier_layers.filter((l) => l.tech === c.tech && l.pci === c.pci);
    const twins = carriers.filter((o) => o.tech === c.tech && o.pci === c.pci);
    return same.length === 1 && twins.length === 1 ? same[0] : null;
  };
  return (
    <Card className={CARD_SHELL}>
      <CardHead section="carriers" />
      <CardContent className={CARD_CONTENT}>
        {carriers.length === 0 ? (
          <p className="text-sm text-on-surface-variant">{t("link_check.carriers.empty")}</p>
        ) : (
          <div className={CARRIER.STACK}>
            {carriers.map((c, i) => (
              <div key={`${c.band}-${c.pci}-${i}`} className={CARRIER.ROW}>
                <div className={CARRIER.HEAD}>
                  <Tag variant={c.tech === "NR" ? "nr" : "lte"}>{c.band}</Tag>
                  <span className={CARRIER.ROLE}>
                    {t(c.role === "PCC" ? "link_check.carriers.primary" : "link_check.carriers.secondary")}
                  </span>
                  <span className={CARRIER.WIDTH}>
                    {streams(c) ? (
                      <span className="mr-2 font-medium text-on-surface-variant">
                        {t("link_check.carriers.streams", { count: streams(c)!.dl })}
                      </span>
                    ) : null}
                    {fmt(c.bw_mhz, "MHz")}
                  </span>
                </div>
                <div className={CARRIER.FIGURES}>
                  <Figure label={t("link_check.metric.pci")} value={c.pci === null ? dash : String(c.pci)} />
                  <Figure label={t("link_check.metric.rsrp")} value={fmt(c.rsrp, "dBm")} />
                  <Figure label={t("link_check.metric.rsrq")} value={fmt(c.rsrq, "dB")} />
                  <Figure label={t("link_check.metric.sinr")} value={fmt(c.sinr, "dB")} />
                </div>
              </div>
            ))}
          </div>
        )}
        <div className={CARRIER.TOTAL}>
          <span className={CARRIER.TOTAL_KEY}>{t("link_check.carriers.total")}</span>
          <span className={CARRIER.TOTAL_VALUE}>{total} MHz</span>
        </div>
      </CardContent>
    </Card>
  );
}

// Findings -------------------------------------------------------------------------

export function FindingsCard({ findings }: { findings: Finding[] }) {
  const { t } = useTranslation("cellular");
  return (
    <Card className={CARD_SHELL}>
      <CardHead section="findings" />
      <CardContent className={CARD_CONTENT}>
        <ol className={FINDING.STACK}>
          {findings.map((f, i) => (
            <li key={`${f.kind}-${f.text}-${i}`} className={FINDING.ROW}>
              <Badge variant={FINDING_VARIANT[f.kind]}>
                <MaterialSymbol name={FINDING_GLYPH[f.kind]} size={GLYPH.CHIP} filled />
                {t(`link_check.findings.label.${f.kind}`)}
              </Badge>
              <p className={FINDING.TEXT}>{t(`link_check.findings.text.${f.text}`, f.params)}</p>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

// Settings -------------------------------------------------------------------------

function formatCap(kbps: number | null, t: (k: string, o?: Record<string, string>) => string): string {
  if (kbps === null) return t("link_check.settings.not_reported");
  if (kbps >= 1_000_000) {
    const v = kbps / 1_000_000;
    return t("link_check.units.gbps", { v: v.toFixed(v >= 10 ? 0 : 2).replace(/\.?0+$/, "") });
  }
  const v = kbps / 1000;
  return t("link_check.units.mbps", { v: v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, "") });
}

const FACTS = ["lte_ca", "nr_ca", "nr_4x4", "ul_256qam"] as const;

export function SettingsCard({ settings }: { settings: LinkSettings | null }) {
  const { t } = useTranslation("cellular");
  const tt = (k: string, o?: Record<string, string>) => t(k, o);
  return (
    <Card className={CARD_SHELL}>
      <CardHead section="settings" />
      <CardContent className={CARD_CONTENT}>
        <div className={SETTING.GRID}>
          {settings === null
            ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className={SKELETON.SETTING_ROW} />)
            : (
              <>
                <div className={SETTING.ROW}>
                  <span className={SETTING.KEY}>{t("link_check.settings.cap_dl")}</span>
                  <span className={SETTING.VALUE}>{formatCap(settings.ambr_dl_kbps, tt)}</span>
                </div>
                <div className={SETTING.ROW}>
                  <span className={SETTING.KEY}>{t("link_check.settings.cap_ul")}</span>
                  <span className={SETTING.VALUE}>{formatCap(settings.ambr_ul_kbps, tt)}</span>
                </div>
                {FACTS.map((key) => {
                  const v = settings[key];
                  return (
                    <div key={key} className={SETTING.ROW}>
                      <span className={SETTING.KEY}>{t(`link_check.settings.${key}`)}</span>
                      {v === false ? (
                        <Badge variant="info">
                          <MaterialSymbol name="block" size={GLYPH.CHIP} filled />
                          {t("link_check.settings.off")}
                        </Badge>
                      ) : (
                        <span className={cn(SETTING.VALUE, v === null && "text-on-surface-variant")}>
                          {v === null ? t("link_check.settings.unknown") : t("link_check.settings.on")}
                        </span>
                      )}
                    </div>
                  );
                })}
              </>
            )}
        </div>
      </CardContent>
    </Card>
  );
}
