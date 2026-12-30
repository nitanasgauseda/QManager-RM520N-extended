"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MaterialSymbol, type MaterialSymbolName } from "@/components/ui/material-symbol";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { useRadioEvents } from "@/hooks/use-radio-events";
import { cellSector, edgeTone, type EdgeTone } from "@/lib/radio-events";
import type { LatLon } from "@/lib/tower-geo";
import { cn } from "@/lib/utils";
import type { RadioCell, RadioRange, RadioTransition, RadioTransitions } from "@/types/radio-events";

import type { MapArrow } from "./map-view";

// The "Cell transitions" layer: its data, the arrows it hands to the map and the list under it.
const K = "tower_map.transitions";
const FIRST = 10;
const PAGE = 100;
const RANGES: RadioRange[] = ["24h", "7d", "30d"];
const RANGE_MINUTES: Record<RadioRange, number> = { "24h": 1440, "7d": 10_080, "30d": 43_200 };

/** Colour never stands alone: every tone has its own dash pattern, glyph and words. */
export const TONES: Record<EdgeTone, { stroke: string; chip: string; dash?: string; badge: BadgeVariant; glyph: MaterialSymbolName }> = {
  lost: { stroke: "stroke-destructive", chip: "bg-destructive text-destructive-foreground", dash: "14 8 1 8", badge: "destructive", glyph: "error" },
  slow: { stroke: "stroke-warning", chip: "bg-warning text-warning-foreground", dash: "12 9", badge: "warning", glyph: "warning" },
  clear: { stroke: "stroke-success", chip: "bg-success text-success-foreground", badge: "success", glyph: "check_circle" },
  few: { stroke: "stroke-on-surface-variant", chip: "bg-on-surface-variant text-surface", dash: "1 8", badge: "muted", glyph: "help" },
};

const edgeKey = (r: RadioTransition) => `${r.from.key}>${r.to.key}`;
const plmn = (c: RadioCell) => `${c.mcc}-${c.mnc}`;

/** The answers of the layer: the first ten directions of one cell, and the rest of them once asked for. */
export function useTransitions(on: boolean, start: string | null) {
  const [range, setRange] = useState<RadioRange>("7d");
  const [picked, setPicked] = useState<string | null>(null);
  const [instead, setInstead] = useState<{ of: string; cell: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [seen, setSeen] = useState<RadioTransitions | null>(null);
  const [all, setAll] = useState<{ sig: string; rows: RadioTransition[]; last: RadioTransitions | null } | null>(null);

  const wanted = picked ?? start;
  const of = `${range}|${wanted ?? ""}`;
  const cell = instead?.of === of ? instead.cell : wanted;
  const first = useRadioEvents("transitions", { range, cell, limit: FIRST, enabled: on });
  const data = first.data && Array.isArray(first.data.cells) ? first.data : null;
  if (data && data !== seen) setSeen(data);
  // Nothing noted for the wanted cell: the most frequent one stands in.
  const top = data?.cells[0]?.cell.key;
  if (data && top && cell !== top && (cell === null || data.total === 0)) setInstead({ of, cell: top });

  const sig = `${range}|${cell ?? ""}`;
  const more = all?.sig === sig ? all : null;
  const offset = FIRST + (more?.rows.length ?? 0);
  const wantsMore = on && !!more && !!data && offset < data.total && more.last?.rows.length !== 0;
  const next = useRadioEvents("transitions", { range, cell, limit: PAGE, offset, enabled: wantsMore });
  if (more && wantsMore && next.data) setAll({ sig, rows: [...more.rows, ...next.data.rows], last: next.data });

  // A change noted between two pages moves the list by one: a direction must not show twice.
  const extra = more?.rows;
  const rows = useMemo(() => {
    const byKey = new Map<string, RadioTransition>();
    for (const r of [...(data?.rows ?? []), ...(extra ?? [])]) if (!byKey.has(edgeKey(r))) byKey.set(edgeKey(r), r);
    return [...byKey.values()];
  }, [data, extra]);

  return {
    range,
    setRange: (r: RadioRange) => {
      setRange(r);
      setSelected(null);
    },
    cell,
    setCell: (c: string) => {
      setPicked(c);
      setSelected(null);
    },
    sig,
    data,
    /** The last good answer, so the controls stay while the next one loads. */
    seen: data ?? seen,
    failed: first.error !== null || (first.data !== null && data === null),
    retry: first.refresh,
    rows,
    selected,
    setSelected,
    rest: {
      canAsk: !more && !!data && data.total > FIRST,
      isLoading: wantsMore && next.error === null,
      failed: wantsMore && next.error !== null,
      ask: () => (more ? next.refresh() : setAll({ sig, rows: [], last: null })),
    },
  };
}
export type Transitions = ReturnType<typeof useTransitions>;

/** Where each direction runs: a line, one tower, or no known place. */
export type EdgePlace = { from: LatLon; to: LatLon } | "same" | null;

export function edgePlace(r: RadioTransition, at: (c: RadioCell) => LatLon | null): EdgePlace {
  if (r.from.enb !== null && r.from.enb === r.to.enb && plmn(r.from) === plmn(r.to)) return "same";
  const from = at(r.from);
  const to = at(r.to);
  if (!from || !to) return null;
  return from.lat === to.lat && from.lon === to.lon ? "same" : { from, to };
}

/** Words for cells and directions. `net` is the network in use ("246-01"): only another one is named. */
export function useEdgeText(net: string | null) {
  const { t } = useTranslation("cellular");
  const cellName = (c: RadioCell) => {
    const name = c.rat === "lte" ? t(`${K}.cell_lte`, { enb: c.enb, sector: cellSector(c) }) : t(`${K}.cell_nr`, { cell: c.cell });
    return plmn(c) === net ? name : `${plmn(c)} ${name}`;
  };
  const summary = (r: RadioTransition) =>
    [
      `${cellName(r.from)} > ${cellName(r.to)}.`,
      t(`${K}.sum_count`, { n: r.count, rated: r.rated, unrated: r.count - r.rated }),
      r.rated > 0 ? t(`${K}.sum_pings`, { rated: r.rated, lost: r.lost, slow: r.slow }) : t(`${K}.sum_unknown`),
      r.quick_returns > 0 ? t(`${K}.sum_quick`, { n: r.quick_returns }) : "",
    ]
      .filter(Boolean)
      .join(" ");
  return { cellName, summary };
}

export function toArrows(tr: Transitions, places: Map<string, EdgePlace>, summary: (r: RadioTransition) => string): MapArrow[] {
  return tr.rows.flatMap((r) => {
    const key = edgeKey(r);
    const p = places.get(key);
    return p && p !== "same" ? [{ key, ...p, tone: edgeTone(r), quick: r.quick_returns > 0, label: summary(r) }] : [];
  });
}

export const placeEdges = (rows: RadioTransition[], at: (c: RadioCell) => LatLon | null) =>
  new Map(rows.map((r) => [edgeKey(r), edgePlace(r, at)] as const));

const ROW = "rounded-card px-4 py-3";
const BUTTON =
  "flex min-h-11 w-full flex-col gap-2 text-left outline-none focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:ring-[3px]";
const FACTS = "flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] leading-5 tabular-nums @4xl/card:grid @4xl/card:grid-cols-[repeat(6,1fr)_1.7fr]";
const NOTE = "text-on-surface-variant text-sm text-pretty";

const QuickMark = () => (
  <span className="grid size-4 shrink-0 place-items-center rounded-full bg-lte text-lte-foreground">
    <MaterialSymbol name="restart_alt" size={12} />
  </span>
);

export function TransitionsPanel({ tr, places, net }: { tr: Transitions; places: Map<string, EdgePlace>; net: string | null }) {
  const { t, i18n } = useTranslation("cellular");
  const { cellName, summary } = useEdgeText(net);
  const lang = i18n.language;
  const { data, seen, rows, rest } = tr;

  const time = (e: number) => new Date(e * 1000).toLocaleString(lang, { dateStyle: "short", timeStyle: "short" });
  const span = (min: number) =>
    (min < 60 ? Math.round(min) : min / 60).toLocaleString(lang, {
      style: "unit",
      unit: min < 60 ? "minute" : "hour",
      maximumFractionDigits: min < 600 ? 1 : 0,
    });

  let coverage: string | null = null;
  if (data && data.since !== null) {
    const total = Math.min(RANGE_MINUTES[data.range], Math.max(1, (data.to - data.since) / 60));
    const share = Math.min(1, data.close_minutes / total);
    const pct = (share > 0 && share < 0.01 ? 0.01 : share).toLocaleString(lang, { style: "percent" });
    coverage = t(`${K}.coverage`, {
      seen: span(Math.min(data.close_minutes, total)),
      total: span(total),
      share: share > 0 && share < 0.01 ? `< ${pct}` : pct,
    });
    if (data.since > data.from) coverage += ` ${t(`${K}.since`, { time: time(data.since) })}`;
  }

  // The backend names the 60 busiest cells; the one on screen can be outside them.
  const options = (seen?.cells ?? []).map((c) => c.cell);
  if (tr.cell && !options.some((c) => c.key === tr.cell)) {
    const own = rows.flatMap((r) => [r.from, r.to]).find((c) => c.key === tr.cell);
    if (own) options.unshift(own);
  }
  const bandOf = (c: RadioCell) => (c.band ? c.band.replace(/^N/, "n") : null);
  const current = options.find((c) => c.key === tr.cell);
  const optionLabel = (c: RadioCell) => (c.band ? `${cellName(c)} (${bandOf(c)})` : cellName(c));

  const cellTitle = (c: RadioCell) => (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1">
      <span className="min-w-0 break-words">{cellName(c)}</span>
      {c.band ? <Tag variant={c.rat}>{bandOf(c)}</Tag> : null}
    </span>
  );
  const part = (n: number, r: RadioTransition) => (r.rated > 0 ? t(`${K}.of`, { n, rated: r.rated }) : "—");

  let body: React.ReactNode;
  if (tr.failed) {
    body = (
      <div role="status" className="flex flex-wrap items-center gap-3">
        <p className={NOTE}>{t(`${K}.failed`)}</p>
        <Button type="button" size="action" variant="tonal-neutral" onClick={tr.retry}>
          <MaterialSymbol name="refresh" size={18} />
          {t("tower_map.condition.retry")}
        </Button>
      </div>
    );
  } else if (!data) {
    body = (
      <div className="flex flex-col gap-2" role="status" aria-label={t(`${K}.loading`)}>
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn(ROW, "bg-surface-container flex flex-col gap-2")}>
            <Skeleton className="h-5 w-3/5" />
            <Skeleton className="h-5 w-full" />
          </div>
        ))}
      </div>
    );
  } else if (data.since === null || rows.length === 0) {
    body = <p className={NOTE}>{t(`${K}.empty`)}</p>;
  } else {
    body = (
      <>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs" aria-label={t(`${K}.legend`)}>
          {(Object.keys(TONES) as EdgeTone[]).map((tone) => (
            <li key={tone} className="flex items-center gap-2">
              <svg width="42" height="6" aria-hidden="true" className="shrink-0">
                <line x1="3" y1="3" x2="39" y2="3" strokeWidth="4" strokeLinecap="round" strokeDasharray={TONES[tone].dash} className={TONES[tone].stroke} />
              </svg>
              {t(`${K}.tone.${tone}`)}
            </li>
          ))}
          <li className="flex items-center gap-2">
            <QuickMark />
            {t(`${K}.quick_legend`)}
          </li>
        </ul>
        <ul className="flex flex-col gap-2">
          {rows.map((r) => {
            const key = edgeKey(r);
            const tone = edgeTone(r);
            const place = places.get(key);
            const open = tr.selected === key;
            const facts: [string, string][] = [
              ["count", String(r.count)],
              ["rated", String(r.rated)],
              ["unrated", String(r.count - r.rated)],
              ["lost", part(r.lost, r)],
              ["slow", part(r.slow, r)],
              ["quick", String(r.quick_returns)],
              ["last", time(r.last)],
            ];
            return (
              <li key={key} className={cn(ROW, open ? "bg-primary-container text-on-primary-container" : "bg-surface-container")}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => tr.setSelected(open ? null : key)}
                  className={cn(BUTTON, "-mx-4 -my-3 w-[calc(100%+2rem)] px-4 py-3 rounded-card")}
                >
                  <span className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold tabular-nums">
                      {cellTitle(r.from)}
                      <MaterialSymbol name="chevron_right" size={16} />
                      <span className="sr-only">{">"}</span>
                      {cellTitle(r.to)}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {place === "same" || !place ? <Tag className="whitespace-normal">{t(`${K}.${place ?? "no_place"}`)}</Tag> : null}
                      {r.quick_returns > 0 ? (
                        <span className="flex items-center gap-1.5 text-xs font-medium">
                          <QuickMark />
                          {t(`${K}.quick_mark`)}
                        </span>
                      ) : null}
                      <Badge variant={TONES[tone].badge} className="whitespace-normal">
                        <MaterialSymbol name={TONES[tone].glyph} size={12} />
                        {t(`${K}.tone.${tone}`)}
                      </Badge>
                    </span>
                  </span>
                  <span className={FACTS}>
                    {facts.map(([name, value]) => (
                      <span key={name} className="flex flex-wrap gap-x-1.5 @4xl/card:flex-col">
                        <span className={open ? "opacity-80" : "text-on-surface-variant"}>{t(`${K}.col.${name}`)}</span>
                        <span className="font-semibold">{value}</span>
                      </span>
                    ))}
                  </span>
                </button>
                {open ? (
                  <div className="mt-3 flex max-w-[70ch] flex-col gap-1 text-sm text-pretty">
                    <p>{summary(r)}</p>
                    {tone === "few" ? <p>{t(`${K}.few_note`)}</p> : null}
                    <p className="text-xs break-words tabular-nums opacity-80">
                      {t(`${K}.cell_numbers`, { from: `${r.from.cell} (${plmn(r.from)})`, to: `${r.to.cell} (${plmn(r.to)})` })}
                    </p>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {rest.canAsk || rest.isLoading || rest.failed ? (
          <div className="flex flex-wrap items-center gap-3">
            {rest.failed ? <p className={NOTE}>{t(`${K}.failed`)}</p> : null}
            <Button type="button" size="action" variant="tonal-neutral" disabled={rest.isLoading} onClick={rest.ask}>
              {rest.isLoading ? <MaterialSymbol name="progress_activity" size={18} className="motion-safe:animate-spin" /> : null}
              {rest.failed ? t("tower_map.condition.retry") : t(`${K}.show_all`, { n: data.total })}
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <section aria-labelledby="cell-transitions" className="flex flex-col gap-3 pt-2">
      <div className="flex flex-col gap-1">
        <h3 id="cell-transitions" className="text-sm font-semibold">
          {t(`${K}.title`)}
        </h3>
        <p className={NOTE}>{t(`${K}.description`)}</p>
      </div>
      {seen?.enabled === false && !tr.failed ? (
        <p className="flex items-start gap-2 text-sm text-pretty">
          <MaterialSymbol name="info" size={18} className="mt-px shrink-0" />
          {t(`${K}.disabled`)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2.5">
        <SegmentedField
          value={tr.range}
          onValueChange={tr.setRange}
          options={RANGES.map((r) => ({ value: r, label: t(`${K}.range.${r}`), numeric: true }))}
          ariaLabel={t(`${K}.range_label`)}
          breakpoint="lg"
          glyph={(className) => <MaterialSymbol name="check" filled size={SEGMENTED.GLYPH} aria-hidden="true" className={className} />}
        />
        {options.length > 0 && tr.cell ? (
          <Select value={tr.cell} onValueChange={(v) => v && tr.setCell(v)}>
            <SelectTrigger host="container" aria-label={t(`${K}.cell_label`)} className="w-full min-w-0 @lg/card:w-auto">
              <SelectValue>{current ? optionLabel(current) : null}</SelectValue>
            </SelectTrigger>
            <SelectContent className="max-w-[calc(100vw-2rem)] rounded-tile">
              {options.map((c) => (
                <SelectItem key={c.key} value={c.key}>
                  {optionLabel(c)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      {body}
      {coverage ? (
        <p className="text-on-surface-variant max-w-[80ch] text-xs leading-relaxed text-pretty">
          {coverage} {t(`${K}.coverage_note`)}
          {data && data.skipped > 0 ? ` ${t(`${K}.skipped`, { n: data.skipped })}` : ""}
        </p>
      ) : null}
    </section>
  );
}
