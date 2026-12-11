"use client";

import * as React from "react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { MetricBar } from "@/components/ui/metric-bar";
import { Tag } from "@/components/ui/tag";
import { cn } from "@/lib/utils";
import type { CellScanDiff, CellScanResult } from "@/types/cell-scanner";
import { RSRP_THRESHOLDS, signalToProgress, type SignalQuality } from "@/types/modem-status";

import { qualityInkClass, qualityMeterTone } from "../signal-quality-display";
import { BADGE_GLYPH_SIZE, SPECTRUM, networkIdentity, signalTier, type SignalTier } from "./shapes";

/** Previous and current sweep's cell keys, so a reload of the same sweep keeps its marks. */
const STORE_KEY = "qm_cell_scan_keys";

interface StoredKeys {
  sig: string;
  keys: string[];
  prev: string[] | null;
}

/** Matches the worker's own diff key minus MCC/MNC, which the diff cells do not carry. */
function cellKey(c: Pick<CellScanResult, "networkType" | "earfcn" | "pci">): string {
  return `${c.networkType}|${c.earfcn}|${c.pci}`;
}

function readStored(): StoredKeys | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StoredKeys>;
    if (typeof v.sig !== "string" || !Array.isArray(v.keys)) return null;
    return { sig: v.sig, keys: v.keys, prev: Array.isArray(v.prev) ? v.prev : null };
  } catch {
    return null;
  }
}

function writeStored(v: StoredKeys) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(v));
  } catch {
    // Private mode or full storage: the marks are a convenience.
  }
}

/**
 * Keys of cells absent from the previous sweep. The worker's own diff wins when it
 * sent one, so this view and the changes card never disagree.
 */
export function useNewCellKeys(results: CellScanResult[], complete: boolean, diff: CellScanDiff | null) {
  const [fromStore, setFromStore] = React.useState<Set<string>>(() => new Set());

  React.useEffect(() => {
    if (!complete || results.length === 0) return;
    const keys = [...new Set(results.map(cellKey))].sort();
    const sig = keys.join(",");
    const stored = readStored();
    const prev = stored?.sig === sig ? stored.prev : (stored?.keys ?? null);
    writeStored({ sig, keys, prev });
    const prevSet = new Set(prev ?? []);
    setFromStore(new Set(prev ? keys.filter((k) => !prevSet.has(k)) : []));
  }, [results, complete]);

  return React.useMemo(() => (diff ? new Set(diff.new.map(cellKey)) : fromStore), [diff, fromStore]);
}

const TIER_QUALITY: Record<SignalTier, SignalQuality> = {
  good: "good",
  fair: "fair",
  poor: "poor",
  none: "none",
};

const TIER_LABEL: Record<SignalTier, string> = {
  good: "cell_scanner.signal.good",
  fair: "cell_scanner.signal.fair",
  poor: "cell_scanner.signal.poor",
  none: "cell_scanner.signal.none",
};

interface BandGroup {
  key: string;
  label: string;
  cells: CellScanResult[];
}

interface TechGroup {
  tech: "nr" | "lte";
  bands: BandGroup[];
  count: number;
}

const byStrength = (a: CellScanResult, b: CellScanResult) =>
  // 0 is the worker's "not measured" sentinel: last.
  (b.signalStrength || -999) - (a.signalStrength || -999);

function groupCells(results: CellScanResult[]): TechGroup[] {
  const techs: TechGroup[] = [];
  for (const tech of ["nr", "lte"] as const) {
    const cells = results.filter((c) => networkIdentity(c.networkType) === tech);
    if (cells.length === 0) continue;
    const bands = new Map<number, CellScanResult[]>();
    for (const c of cells) bands.set(c.band, [...(bands.get(c.band) ?? []), c]);
    techs.push({
      tech,
      count: cells.length,
      bands: [...bands.entries()]
        .sort(([a], [b]) => a - b)
        .map(([band, list]) => ({
          key: `${tech}-${band}`,
          label: `${tech === "nr" ? "n" : "B"}${band}`,
          cells: [...list].sort(byStrength),
        })),
    });
  }
  return techs;
}

function CellLine({ cell, isNew }: { cell: CellScanResult; isNew: boolean }) {
  const { t } = useTranslation("cellular");
  const tier = signalTier(cell.signalStrength);
  const quality = TIER_QUALITY[tier];
  const tone = qualityMeterTone(quality);
  const measured = tier !== "none";
  return (
    <li className={SPECTRUM.ROW}>
      <div className={SPECTRUM.NAME_CELL}>
        <span className={SPECTRUM.NAME_LINE}>
          <span className={SPECTRUM.NAME}>{cell.provider || t("cell_scanner.run.summary_provider_unknown")}</span>
          {isNew ? (
            <Badge variant="info" className="shrink-0">
              <MaterialSymbol name="add" size={BADGE_GLYPH_SIZE} />
              {t("cell_scanner.spectrum.new")}
            </Badge>
          ) : null}
        </span>
        <span className={SPECTRUM.META}>
          {t(networkIdentity(cell.networkType) === "nr" ? "cell_scanner.spectrum.meta_nr" : "cell_scanner.spectrum.meta_lte", {
            pci: cell.pci,
            earfcn: cell.earfcn,
          })}
        </span>
      </div>
      <div className={SPECTRUM.LANE} aria-hidden>
        <MetricBar
          value={measured && tone !== null ? signalToProgress(cell.signalStrength, RSRP_THRESHOLDS) : null}
          max={100}
          warnAt={101}
          dangerAt={101}
          colorOverride={tone}
          track="surface-container-high"
        />
      </div>
      <span className={cn(SPECTRUM.VALUE, measured ? qualityInkClass(quality) : "text-on-surface-variant")}>
        {measured ? `${cell.signalStrength} dBm` : "—"}
        <span className="sr-only"> {t(TIER_LABEL[tier])}</span>
      </span>
    </li>
  );
}

/** The latest sweep laid out by technology and band, one signal bar per cell. */
export default function SpectrumView({ results, newKeys }: { results: CellScanResult[]; newKeys: Set<string> }) {
  const { t } = useTranslation("cellular");
  const groups = React.useMemo(() => groupCells(results), [results]);
  const newCount = React.useMemo(() => results.filter((c) => newKeys.has(cellKey(c))).length, [results, newKeys]);

  return (
    <div className={SPECTRUM.ROOT}>
      {newCount > 0 ? <p className={SPECTRUM.SUMMARY}>{t("cell_scanner.spectrum.new_count", { count: newCount })}</p> : null}
      {groups.map((g) => (
        <section key={g.tech} className={SPECTRUM.TECH}>
          <div className={SPECTRUM.TECH_HEAD}>
            <h3 className={SPECTRUM.TECH_TITLE}>
              {t(g.tech === "nr" ? "cell_scanner.spectrum.tech_nr" : "cell_scanner.spectrum.tech_lte")}
            </h3>
            <span className={SPECTRUM.COUNT}>{t("cell_scanner.spectrum.cells", { count: g.count })}</span>
          </div>
          <div className={SPECTRUM.BANDS}>
            {g.bands.map((b) => (
              <div key={b.key} className={SPECTRUM.BAND}>
                <div className={SPECTRUM.BAND_HEAD}>
                  <Tag variant={g.tech}>{b.label}</Tag>
                  <span className={SPECTRUM.COUNT}>{t("cell_scanner.spectrum.cells", { count: b.cells.length })}</span>
                </div>
                <ul className={SPECTRUM.LIST}>
                  {b.cells.map((c) => (
                    <CellLine key={c.id} cell={c} isNew={newKeys.has(cellKey(c))} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
