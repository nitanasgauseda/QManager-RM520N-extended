"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { ConditionScreen } from "@/components/cellular/condition-screen";
import { simPlmnFromImsi } from "@/components/cellular/cell-scanner/sim-plmn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { SegmentedField, SEGMENTED } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useLinkLocation } from "@/hooks/use-link-check";
import { useModemStatus } from "@/hooks/use-modem-status";
import { type TowerMutationResult, useTowerMap, type CellEstimate } from "@/hooks/use-tower-map";
import { useTowerMasts } from "@/hooks/use-tower-masts";
import {
  bearingDeg,
  cellMapperUrl,
  compassPoint,
  countryCentre,
  distanceM,
  LTE_TA_STEP_M,
  magneticBearing,
  parseTowerKey,
  isGnbNumber,
  oldGnb,
  savedKeys,
  savedPosition,
  taAgreement,
  TOWER_ID_MAX,
  towerIdFromCell,
  towerKey,
  type LatLon,
  type OverrideSource,
} from "@/lib/tower-geo";
import { mastCandidates, matchMast, type Mast } from "@/lib/tower-osm";
import { Tag } from "@/components/ui/tag";
import { copyText } from "@/lib/clipboard";
import { MAX_IMPORT_BYTES, MAX_SAVED_TOWERS, parseCoordinates, parseTowerFile } from "@/lib/tower-import";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { calculateLteDistance, calculateNrDistance } from "@/types/modem-status";

import type { RadioCell } from "@/types/radio-events";

import type { BaseLayer, MapDot, MapMode, MapTower } from "./map-view";
import { placeEdges, toArrows, TransitionsPanel, useEdgeText, useTransitions } from "./transitions";

const MapView = dynamic(() => import("./map-view"), {
  ssr: false,
  loading: () => <Skeleton className="h-[22rem] w-full rounded-card @3xl/main:h-[32rem]" />,
});

const K = "tower_map";
/** With an OpenCelliD key the page refreshes a database older than this when it opens. */
const AUTO_REFRESH_S = 7 * 86_400;

const CARD = "@container/card gap-5 rounded-card border-0 bg-surface py-6 shadow-sm";
const PAD = "px-7";
const ROW = "flex items-center justify-between gap-4 rounded-pill bg-surface-container px-4 py-[0.6875rem]";
const ROW_LABEL = "text-[0.8125rem] font-semibold leading-5 text-on-surface-variant";
const ROW_VALUE = "min-w-0 truncate text-right text-[0.8125rem] font-semibold leading-5 tabular-nums";

function fmtDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`;
}

interface ScannedTower {
  key: string;
  r: "L" | "N";
  mnc: number;
  id: number;
  provider: string;
  bands: number[];
  rsrp: number;
  at: LatLon | null;
}

function Row({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className={ROW}>
      <span className={cn(ROW_LABEL, "shrink-0")}>{label}</span>
      {children ?? <span className={ROW_VALUE}>{value || "—"}</span>}
    </div>
  );
}

/** The timing-advance ring and neighbour count, as the network sees them. */
function OperatorLocationCard({ centre }: { centre: string | null }) {
  const { t } = useTranslation("cellular");
  const { location, error, isLoading, retry } = useLinkLocation();
  const ta = location?.lte_ta ?? null;

  let body: React.ReactNode;
  if (isLoading && !location) {
    body = (
      <>
        <Skeleton className="h-[2.625rem] w-full rounded-pill" />
        <Skeleton className="h-[2.625rem] w-full rounded-pill" />
      </>
    );
  } else if (error && !location) {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-on-surface-variant text-sm text-pretty">{t(`${K}.operator.error`)}</p>
        <Button type="button" size="action" variant="tonal-neutral" onClick={() => void retry()}>
          <MaterialSymbol name="refresh" size={18} />
          {t(`${K}.operator.retry`)}
        </Button>
      </div>
    );
  } else {
    body = (
      <>
        {ta !== null && centre ? <Row label={t(`${K}.operator.centre`)} value={centre} /> : null}
        {ta !== null ? (
          <Row label={t(`${K}.operator.ring`)}>
            <span className={ROW_VALUE}>
              {t(`${K}.operator.ring_value`, { distance: fmtDistance(ta * LTE_TA_STEP_M), step: Math.round(LTE_TA_STEP_M), ta })}
            </span>
          </Row>
        ) : null}
        <Row label={t(`${K}.operator.neighbours`)} value={String(location?.neighbours ?? 0)} />
        {ta === null ? (
          <p className="text-on-surface-variant pt-1 text-sm text-pretty">{t(`${K}.operator.no_ta`)}</p>
        ) : !centre ? (
          <p className="text-on-surface-variant pt-1 text-sm text-pretty">{t(`${K}.operator.no_tower`)}</p>
        ) : null}
      </>
    );
  }

  return (
    <Card className={CARD}>
      <CardHeader className={PAD}>
        <CardTitle className="text-lg leading-tight">{t(`${K}.operator.title`)}</CardTitle>
        <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.operator.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={cn(PAD, "grid grid-cols-1 gap-x-8 gap-y-4 @3xl/card:grid-cols-2")}>
        <div className="flex min-w-0 flex-col gap-[0.3125rem]" aria-busy={isLoading && !location}>
          {body}
        </div>
        <div className="flex max-w-[60ch] flex-col gap-2 text-sm leading-relaxed text-pretty">
          <p>{t(`${K}.operator.always`)}</p>
          <p className="text-on-surface-variant">{t(`${K}.operator.narrow`)}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export default function TowerMapComponent() {
  const { t, i18n } = useTranslation("cellular");
  const { data, isLoading: statusLoading, error: statusError } = useModemStatus();

  // The network that serves the modem; the SIM's own only when the modem does not name it (no service yet).
  const sim = simPlmnFromImsi(data?.device?.imsi);
  const netMcc = data?.network?.mcc ?? null;
  const netMnc = data?.network?.mnc ?? null;
  const net = useMemo(() => (netMcc && netMnc ? { mcc: netMcc, mnc: netMnc } : null), [netMcc, netMnc]);
  const plmn = net ? { mcc: Number(net.mcc), mncs: [Number(net.mnc)] } : sim;
  const mcc = plmn?.mcc ?? null;
  const mnc = plmn?.mncs[0] ?? null;
  const tm = useTowerMap(mcc);

  const [mode, setMode] = useState<MapMode>("view");
  const [aimKey, setAimKey] = useState<string | null>(null);
  const [layer, setLayer] = useState<BaseLayer>("map");
  const [allOperators, setAllOperators] = useState(false);

  // Serving tower: in SA the 5G cell itself, the LTE eNB otherwise (NSA anchors on LTE).
  const isSA = data?.network?.type === "5G-SA";
  const radio: "L" | "N" = isSA && data?.nr?.cell_id ? "N" : "L";
  const servingId = radio === "N" ? (data?.nr?.cell_id ?? null) : (data?.lte?.enodeb_id ?? null);
  const taKm = radio === "N" ? calculateNrDistance(data?.nr?.ta ?? null) : calculateLteDistance(data?.lte?.ta ?? null);
  const taM = taKm !== null ? taKm * 1000 : null;
  const key = mcc !== null && mnc !== null && servingId !== null ? towerKey(mcc, mnc, radio, servingId) : null;

  const home = tm.state?.home ?? null;
  const overrideKeys =
    mcc !== null && mnc !== null && servingId !== null
      ? savedKeys(tm.state?.overrides, mcc, mnc, radio, servingId)
      : [];
  const overrideKey: string | null = overrideKeys[0] ?? null;
  const override = overrideKey ? tm.state?.overrides[overrideKey] : undefined;
  const row = useMemo(
    () => tm.index?.towers.find((r) => r.r === radio && r.m === mnc && r.e === servingId) ?? null,
    [tm.index, radio, mnc, servingId],
  );
  const estimateAt = useMemo<LatLon | null>(() => (row ? { lat: row.la, lon: row.lo } : null), [row]);
  const osm = useTowerMasts(tm.state?.masts === true, mcc, estimateAt ?? home);
  const enb = radio === "L" ? servingId : null;
  // One reading per tower: the advance flickers by a step, and the offers must not trade places under a finger.
  const [ring, setRing] = useState<{ key: string | null; m: number | null }>({ key: null, m: null });
  const ringNow = radio === "L" ? taM : null;
  if (ring.key !== key || (ring.m === null && ringNow !== null)) setRing({ key, m: ringNow });
  const ringM = ring.key === key ? ring.m : null;
  const match = useMemo(
    () => matchMast(osm.masts, net, enb, estimateAt, home, ringM),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [osm.masts, net, enb, estimateAt, home?.lat, home?.lon, ringM],
  );
  const matched = match && !match.conflict ? match.mast : null;
  const towerAt: LatLon | null = override ?? matched ?? estimateAt;
  const source: "yours" | OverrideSource | "mapped" | "database" | "missing" = override
    ? (override.src ?? "yours")
    : matched
      ? "mapped"
      : row
        ? "database"
        : "missing";
  const offered = useMemo(() => {
    if (override || matched || enb === null) return [];
    const list = mastCandidates(osm.masts, estimateAt, home, ringM, data?.network?.carrier ?? "");
    if (!match) return list;
    const first = { mast: match.mast, fromEstimate: match.fromEstimate, fitsTa: null };
    return [first, ...list.filter((c) => c.mast.osm !== match.mast.osm)].slice(0, 5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [osm.masts, !!override, matched, match, enb, estimateAt, home?.lat, home?.lon, ringM, data?.network?.carrier]);
  const country = useMemo(() => countryCentre(tm.index), [tm.index]);

  const dist = home && towerAt ? distanceM(home, towerAt) : null;
  const bearing = home && towerAt ? bearingDeg(home, towerAt) : null;
  const agreement = dist !== null && taM !== null ? taAgreement(dist, taM) : null;
  // A 5G cell keeps its own number. Lists of the user's and older versions name a gNB, which is much shorter.
  const kindOf = (r: "L" | "N", id: number) =>
    r === "L" ? "eNB" : isGnbNumber(id) ? "gNB" : t("radio_info.rows.nr_cell");
  const idLabel = kindOf(radio, servingId ?? 0);
  const mastName = (m: Mast) => m.op ?? t(`${K}.masts.kind.${m.maybe ? "maybe" : m.kind === "roof" || m.kind === "building" ? "roof" : "mast"}`);

  const towerLabel = (id: number, at: LatLon, prefix: string = idLabel) => {
    if (!home) return `${prefix} ${id}`;
    const b = bearingDeg(home, at);
    return `${prefix} ${id} · ${fmtDistance(distanceM(home, at))} · ${Math.round(b)}° ${compassPoint(b)}`;
  };

  const serving = useMemo(
    () =>
      towerAt && servingId !== null && key
        ? { key, at: towerAt, label: towerLabel(servingId, towerAt), corrected: !!override }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [towerAt?.lat, towerAt?.lon, servingId, key, !!override, home?.lat, home?.lon],
  );

  const indexMap = useMemo(() => {
    const m = new Map<string, { lat: number; lon: number }>();
    for (const r of tm.index?.towers ?? []) {
      m.set(`${r.r}|${r.m}|${r.e}`, { lat: r.la, lon: r.lo });
      if (r.r === "N") m.set(`old|${r.m}|${oldGnb(r.e)}`, { lat: r.la, lon: r.lo });
    }
    return m;
  }, [tm.index]);

  // Every tower of the index, wherever the user is: no location and no known serving tower needed.
  const others: MapDot[] = useMemo(() => {
    if (!tm.index || mnc === null || mcc === null) return [];
    const dot = (r: "L" | "N", m: number, e: number, at: LatLon): MapDot => {
      const id = kindOf(r, e);
      return {
        key: `${r}-${m}-${e}`,
        at,
        label: () => towerLabel(e, at, m === mnc ? id : `${mcc}-${String(m).padStart(2, "0")} ${id}`),
      };
    };
    // Saved towers the database does not have.
    const own: MapDot[] = [];
    for (const [k, at] of Object.entries(tm.state?.overrides ?? {})) {
      const p = parseTowerKey(k);
      if (!p || p.mcc !== mcc || (!allOperators && p.mnc !== mnc)) continue;
      const isKnown = (r: "L" | "N") =>
        indexMap.has(`${r}|${p.mnc}|${p.id}`) ||
        (r === "N" && indexMap.has(`old|${p.mnc}|${p.id}`)) ||
        (p.mnc === mnc && r === radio && (p.id === servingId || k === overrideKey));
      if (p.r ? isKnown(p.r) : isKnown("L") || isKnown("N")) continue;
      own.push(dot(p.r ?? (p.id > TOWER_ID_MAX.L ? "N" : "L"), p.mnc, p.id, at));
    }
    const known = tm.index.towers
      .filter((r) => (allOperators || r.m === mnc) && !(r.m === mnc && r.r === radio && r.e === servingId))
      .map((r) => dot(r.r, r.m, r.e, savedPosition(tm.state?.overrides, mcc, r.m, r.r, r.e) ?? { lat: r.la, lon: r.lo }));
    return own.length ? known.concat(own) : known;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tm.index, indexMap, tm.state?.overrides, mnc, mcc, radio, servingId, overrideKey, allOperators, home?.lat, home?.lon, i18n.language]);

  const mastDots: MapDot[] = useMemo(
    () =>
      osm.masts.map((m) => ({
        key: m.osm,
        at: m,
        label: () => (home ? `${mastName(m)} · ${fmtDistance(distanceM(home, m))}` : mastName(m)),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [osm.masts, home?.lat, home?.lon, i18n.language],
  );
  const candidateMarks: MapTower[] = useMemo(
    () => offered.map((c) => ({ key: c.mast.osm, at: c.mast, label: mastName(c.mast) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [offered, i18n.language],
  );
  const [focus, setFocus] = useState<LatLon | null>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const lookAt = (p: LatLon) => {
    // On a phone the list sits below the map.
    mapBox.current?.scrollIntoView({ block: "nearest" });
    setLayer("satellite");
    setFocus({ lat: p.lat, lon: p.lon });
  };

  // Towers from the last Cell Scanner sweep, located through the same index and corrections.
  const scanned: ScannedTower[] = useMemo(() => {
    const cells = tm.state?.scan?.cells ?? [];
    if (mcc === null) return [];
    const groups = new Map<string, ScannedTower>();
    for (const c of cells) {
      if (c.mcc !== mcc || !c.cell) continue;
      const r: "L" | "N" = c.type === "NR5G" ? "N" : "L";
      const id = towerIdFromCell(r, c.cell);
      const k = towerKey(mcc, c.mnc, r, id);
      const g = groups.get(k) ?? { key: k, r, mnc: c.mnc, id, provider: c.provider, bands: [], rsrp: c.rsrp, at: null };
      if (c.band && !g.bands.includes(c.band)) g.bands.push(c.band);
      if (c.rsrp > g.rsrp) g.rsrp = c.rsrp;
      groups.set(k, g);
    }
    const out = [...groups.values()];
    for (const g of out) {
      g.bands.sort((a, b) => a - b);
      g.at = savedPosition(tm.state?.overrides, mcc, g.mnc, g.r, g.id) ?? indexMap.get(`${g.r}|${g.mnc}|${g.id}`) ?? null;
    }
    return out.sort((a, b) => b.rsrp - a.rsrp);
  }, [tm.state?.scan, tm.state?.overrides, indexMap, mcc]);

  const scannedOnMap: MapTower[] = useMemo(
    () =>
      scanned
        .filter((g) => g.at)
        .map((g) => ({
          key: `scan-${g.key}`,
          at: g.at!,
          label: `${g.provider} · ${towerLabel(g.id, g.at!, kindOf(g.r, g.id))} · ${g.rsrp} dBm`,
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scanned, home?.lat, home?.lon],
  );
  const aim = scanned.find((g) => g.key === aimKey && g.at)?.at ?? null;

  // --- Cell transitions: observed cell changes, off until asked for ------------
  const [transitions, setTransitions] = useState<{ start: string | null } | null>(null);
  const tr = useTransitions(transitions !== null, transitions?.start ?? null);
  const netKey = net ? `${net.mcc}-${net.mnc}` : null;
  const servingCellKey = () => {
    const id = isSA ? data?.nr?.cell_id : data?.lte?.cell_id;
    return netKey && id ? `${netKey}-${isSA ? "n" : ""}${id}` : null;
  };
  const transitionCells = tr.seen?.cells;
  const edgePlaces = useMemo(() => {
    const at = (c: RadioCell): LatLon | null => {
      // A standalone 5G cell stands under its whole number.
      const r = c.enb === null ? "N" : "L";
      const id = c.enb ?? Number(c.cell);
      const m = Number(c.mnc);
      // The database and the saved keys write 01 and 001 alike. The spelling in use now owns that number; with neither in use, nobody does.
      const inUse = net && net.mcc === c.mcc && Number(net.mnc) === m;
      if (inUse ? net.mnc !== c.mnc : transitionCells?.some((o) => o.cell.mcc === c.mcc && o.cell.mnc !== c.mnc && Number(o.cell.mnc) === m)) return null;
      // The serving tower stands where the map draws it.
      if (key === towerKey(Number(c.mcc), m, r, id)) return towerAt;
      return (
        savedPosition(tm.state?.overrides, Number(c.mcc), m, r, id) ??
        (Number(c.mcc) === mcc ? (indexMap.get(`${r}|${m}|${id}`) ?? null) : null)
      );
    };
    return placeEdges(tr.rows, at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tr.rows, transitionCells, tm.state?.overrides, indexMap, net, mcc, key, towerAt?.lat, towerAt?.lon]);
  const { summary: edgeSummary } = useEdgeText(netKey);
  const arrows = useMemo(
    () => (transitions ? toArrows(tr, edgePlaces, edgeSummary) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transitions, tr.rows, edgePlaces, netKey, i18n.language],
  );

  // --- Handlers (each finished mutation toasts once) ---------------------------
  const onMapClick = async (p: LatLon) => {
    if (mode === "set_home") {
      const r = await tm.saveHome(p);
      if (r.ok) toast.success(t(`${K}.toast.home_saved`));
      else toast.error(t(`${K}.toast.save_failed`));
      setMode("view");
    } else if (mode === "move_tower") {
      await placeTower(p, undefined, moving?.key);
    }
  };
  // The tower "Move tower" was opened for: the modem may change towers while the user types or looks.
  const [moving, setMoving] = useState<{ key: string; name: string } | null>(null);
  const placeTower = async (p: LatLon, src?: OverrideSource, target: string | null | undefined = key) => {
    if (!target) return false;
    const r = await tm.setOverride(target, p, src);
    if (r.ok) toast.success(t(`${K}.toast.tower_saved`));
    else if (r.code === "too_many") toast.error(t(`${K}.import.errors.too_many`, { max: MAX_SAVED_TOWERS }));
    else toast.error(t(`${K}.toast.save_failed`));
    setMode("view");
    return r.ok;
  };
  const [coordDraft, setCoordDraft] = useState("");
  const pasted = parseCoordinates(coordDraft);
  const placePasted = async () => {
    if (pasted && (await placeTower(pasted, undefined, moving?.key))) setCoordDraft("");
  };
  const copyId = async () => {
    if (await copyText(String(servingId))) toast.success(t(`${K}.toast.id_copied`));
    else toast.error(t(`${K}.toast.copy_failed`));
  };
  const [mastsBusy, setMastsBusy] = useState(false);
  const toggleMasts = async () => {
    const on = !tm.state?.masts;
    setMastsBusy(true);
    const r = await tm.setMasts(on);
    setMastsBusy(false);
    if (r.ok) toast.success(t(`${K}.masts.${on ? "shown" : "hidden"}`));
    else toast.error(t(`${K}.toast.save_failed`));
  };
  const importInput = useRef<HTMLInputElement>(null);
  const [importBusy, setImportBusy] = useState(false);
  const imported = Object.values(tm.state?.overrides ?? {}).filter((o) => o.src === "import").length;
  const importFile = async (file: File | undefined) => {
    if (importInput.current) importInput.current.value = "";
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      toast.error(t(`${K}.import.errors.too_big`));
      return;
    }
    setImportBusy(true);
    try {
      const { towers, skipped } = parseTowerFile(await file.text());
      const n = Object.keys(towers).length;
      if (n === 0) toast.error(t(`${K}.import.errors.invalid_import`));
      else if (n > MAX_SAVED_TOWERS) toast.error(t(`${K}.import.errors.too_many`, { max: MAX_SAVED_TOWERS }));
      else {
        const r = await tm.importTowers(towers);
        if (!r.ok) toast.error(t(`${K}.import.errors.${r.code}`, { max: MAX_SAVED_TOWERS, defaultValue: t(`${K}.toast.save_failed`) }));
        else if (r.added === 0) toast.error(t(`${K}.import.errors.all_kept`));
        else toast.success(t(`${K}.import.done`, { n: r.added, skipped: skipped + r.kept }));
      }
    } catch {
      toast.error(t(`${K}.import.errors.invalid_import`));
    } finally {
      setImportBusy(false);
    }
  };
  const removeImport = async () => {
    setImportBusy(true);
    const r = await tm.clearImport();
    setImportBusy(false);
    if (r.ok) toast.success(t(`${K}.import.removed`));
    else toast.error(t(`${K}.toast.save_failed`));
  };
  const resetTower = async () => {
    if (!key) return;
    // An older position may stand behind the newest one: all of them go, or the page would still show a correction.
    let r: TowerMutationResult = { ok: true, code: null, error: null };
    for (const k of overrideKeys) {
      // A key without its radio is cleared as this radio's; the backend keeps the other one's half.
      r = await tm.clearOverride(/-[LN]-/.test(k) ? k : k.replace(/-(\d+)$/, `-${radio}-$1`));
      if (!r.ok) break;
    }
    if (r.ok) toast.success(t(`${K}.toast.tower_reset`));
    else toast.error(t(`${K}.toast.save_failed`));
  };
  const updateDb = async () => {
    const r = await tm.updateDb();
    // A country without masts is no failure; one that lost its update is.
    const masts = r.ok && tm.state?.masts ? await osm.refresh() : "none";
    if (masts === "failed" && osm.masts.length > 0) toast.error(t(`${K}.masts.update_failed`));
    else if (r.ok) toast.success(t(`${K}.toast.db_updated`));
    else toast.error(t(`${K}.db.errors.${r.code ?? "download_failed"}`, { defaultValue: t(`${K}.db.errors.download_failed`) }));
  };
  const [tokenDraft, setTokenDraft] = useState("");
  const [tokenBusy, setTokenBusy] = useState(false);
  const tokenValid = /^[A-Za-z0-9._-]{8,64}$/.test(tokenDraft.trim());
  const saveToken = async () => {
    setTokenBusy(true);
    const r = await tm.saveToken(tokenDraft.trim());
    setTokenBusy(false);
    if (r.ok) {
      setTokenDraft("");
      toast.success(t(`${K}.toast.key_saved`));
    } else toast.error(t(`${K}.db.errors.${r.code ?? "write_failed"}`, { defaultValue: t(`${K}.toast.save_failed`) }));
  };
  const clearToken = async () => {
    setTokenBusy(true);
    const r = await tm.clearToken();
    setTokenBusy(false);
    if (r.ok) toast.success(t(`${K}.toast.key_removed`));
    else toast.error(t(`${K}.toast.save_failed`));
  };

  // Online lookup of the serving cell. The answer belongs to one tower and is dropped when the modem moves on.
  const [estimate, setEstimate] = useState<(CellEstimate & { key: string }) | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const shownEstimate = estimate && estimate.key === key ? estimate : null;
  // One object per answer: a new one on every poll would redraw the map under a dragged marker.
  const mapEstimate = useMemo(
    () => (shownEstimate ? { at: shownEstimate.at, radiusM: shownEstimate.accuracyM } : null),
    [shownEstimate],
  );
  const servingCell = radio === "N" ? data?.nr : data?.lte;
  const lookup = async () => {
    if (!key || mcc === null || mnc === null || !servingCell?.cell_id) return;
    setLookupBusy(true);
    const r = await tm.lookupTower({
      radio: radio === "N" ? "nr" : "lte",
      mcc,
      mnc,
      tac: servingCell.tac ?? null,
      cell: servingCell.cell_id,
      pci: servingCell.pci ?? null,
    });
    setLookupBusy(false);
    if (r.estimate) setEstimate({ ...r.estimate, key });
    else toast.error(t(`${K}.lookup.errors.${r.code ?? "lookup_failed"}`, { defaultValue: t(`${K}.lookup.errors.lookup_failed`) }));
  };
  const acceptEstimate = async () => {
    if (!shownEstimate) return;
    if (await placeTower(shownEstimate.at, "unwired")) setEstimate(null);
  };
  const [unwiredDraft, setUnwiredDraft] = useState("");
  const saveUnwired = async () => {
    setTokenBusy(true);
    const r = await tm.saveUnwired(unwiredDraft.trim());
    setTokenBusy(false);
    if (r.ok) {
      setUnwiredDraft("");
      toast.success(t(`${K}.lookup.key_saved`));
    } else toast.error(t(`${K}.toast.save_failed`));
  };
  const clearUnwired = async () => {
    setTokenBusy(true);
    const r = await tm.clearUnwired();
    setTokenBusy(false);
    if (r.ok) toast.success(t(`${K}.lookup.key_removed`));
    else toast.error(t(`${K}.toast.save_failed`));
  };

  // Background refresh, at most once per page visit: no toast (it is not a user action).
  const autoTried = useRef<number | null>(null);
  const hasToken = tm.state?.hasToken === true;
  const dbBuilt = tm.state?.databases.find((d) => d.mcc === mcc)?.built ?? null;
  const { updateDb: tmUpdateDb, isUpdating } = tm;
  const stateLoaded = tm.state !== null;
  const [autoFailed, setAutoFailed] = useState<{ mcc: number; code: string } | null>(null);
  const autoError = autoFailed?.mcc === mcc ? autoFailed.code : null;
  useEffect(() => {
    if (autoTried.current === mcc || !stateLoaded || mcc === null || isUpdating) return;
    // No database yet: fetch it, or the map stays empty. Otherwise only a stale one, and only with a key.
    if (dbBuilt !== null && (!hasToken || Date.now() / 1000 - dbBuilt <= AUTO_REFRESH_S)) return;
    autoTried.current = mcc;
    const first = dbBuilt === null;
    void tmUpdateDb().then((r) => {
      if (first && !r.ok) setAutoFailed({ mcc, code: r.code ?? "download_failed" });
    });
  }, [stateLoaded, mcc, hasToken, dbBuilt, isUpdating, tmUpdateDb]);

  // --- Conditions ----------------------------------------------------------------
  const header = (
    <div className="flex max-w-[41rem] flex-col gap-1.5">
      <h1 className="text-3xl font-bold tracking-[-0.02em]">{t(`${K}.page.title`)}</h1>
      <p className="text-on-surface-variant text-sm leading-relaxed text-pretty">{t(`${K}.page.description`)}</p>
    </div>
  );

  if ((statusLoading && !data) || (tm.isLoading && !tm.state)) {
    return (
      <div className="@container/main flex flex-col gap-5 p-2" aria-busy="true">
        {header}
        <Skeleton className="h-[22rem] w-full rounded-card @3xl/main:h-[32rem]" />
      </div>
    );
  }
  if (tm.error && !tm.state) {
    return (
      <div className="@container/main flex flex-col gap-5 p-2">
        {header}
        <ConditionScreen
          tone="destructive"
          glyph="error"
          ariaRole="alert"
          title={t(`${K}.condition.load_failed_title`)}
          description={t(`${K}.condition.load_failed_desc`)}
          onRetry={() => void tm.refresh()}
          retryLabel={t(`${K}.condition.retry`)}
        />
      </div>
    );
  }
  if (!plmn) {
    return (
      <div className="@container/main flex flex-col gap-5 p-2">
        {header}
        <ConditionScreen
          tone="neutral"
          glyph="sim_card_alert"
          ariaRole="status"
          title={t(`${K}.condition.no_sim_title`)}
          description={statusError ? t(`${K}.condition.load_failed_desc`) : t(`${K}.condition.no_sim_desc`)}
        />
      </div>
    );
  }

  const db = tm.state?.databases.find((d) => d.mcc === mcc) ?? null;
  const modeHint =
    mode === "set_home"
      ? t(`${K}.map.hint_home`)
      : mode === "move_tower"
        ? towerAt
          ? t(`${K}.map.hint_move`)
          : t(`${K}.map.hint_place`)
        : !home
          ? t(`${K}.map.hint_no_home`)
          : null;

  return (
    <div className="@container/main flex flex-col gap-5 p-2">
      {header}

      <Card className={CARD}>
        <CardHeader className={cn(PAD, "flex flex-wrap items-center justify-between gap-3")}>
          <div className="flex min-w-0 flex-col gap-1">
            <CardTitle className="text-lg leading-tight">{t(`${K}.map.title`)}</CardTitle>
            <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.map.description`)}</CardDescription>
          </div>
          <SegmentedField
            value={layer}
            onValueChange={(v) => setLayer(v as BaseLayer)}
            options={[
              { value: "map", label: t(`${K}.map.layer_map`) },
              { value: "satellite", label: t(`${K}.map.layer_satellite`) },
            ]}
            ariaLabel={t(`${K}.map.layer_label`)}
            breakpoint="never"
            glyph={(className) => (
              <MaterialSymbol name="check" filled size={SEGMENTED.GLYPH} aria-hidden="true" className={className} />
            )}
          />
        </CardHeader>
        <CardContent className={cn(PAD, "flex flex-col gap-3")}>
          <div ref={mapBox} className="scroll-mt-4">
            <MapView
              home={home}
              serving={serving}
              servingTag={t(`${K}.map.connected`, { tower: `${idLabel} ${servingId}` })}
              others={others}
              masts={mastDots}
              candidates={candidateMarks}
              focus={focus}
              scanned={scannedOnMap}
              aim={aim}
              estimate={mapEstimate}
              taRadiusM={taM}
              arrows={arrows}
              arrowsOf={transitions ? tr.sig : ""}
              selectedArrow={transitions ? tr.selected : null}
              onArrow={tr.setSelected}
              mode={mode}
              canDrag={moving?.key === key}
              layer={layer}
              onMapClick={(p) => void onMapClick(p)}
              onTowerDrag={(p) => void placeTower(p)}
              ariaLabel={t(`${K}.map.aria`)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              size="action"
              variant={mode === "set_home" ? "default" : "tonal-neutral"}
              onClick={() => setMode(mode === "set_home" ? "view" : "set_home")}
            >
              <MaterialSymbol name="my_location" size={18} />
              {t(`${K}.map.set_home`)}
            </Button>
            {key ? (
              <Button
                type="button"
                size="action"
                variant={mode === "move_tower" ? "default" : "tonal-neutral"}
                onClick={() => {
                  setCoordDraft("");
                  setMoving({ key, name: `${idLabel} ${servingId}` });
                  setMode(mode === "move_tower" ? "view" : "move_tower");
                }}
              >
                <MaterialSymbol name="edit" size={18} />
                {towerAt ? t(`${K}.map.move_tower`) : t(`${K}.map.place_tower`)}
              </Button>
            ) : null}
            {key && tm.state?.canLookup ? (
              <Button type="button" size="action" variant="tonal-neutral" disabled={lookupBusy} onClick={() => void lookup()}>
                <MaterialSymbol
                  name={lookupBusy ? "progress_activity" : "search"}
                  size={18}
                  className={lookupBusy ? "motion-safe:animate-spin" : undefined}
                />
                {t(`${K}.lookup.find`)}
              </Button>
            ) : null}
            {override ? (
              <Button type="button" size="action" variant="ghost" onClick={() => void resetTower()}>
                <MaterialSymbol name="restart_alt" size={18} />
                {t(`${K}.map.reset_tower`)}
              </Button>
            ) : null}
            {tm.index ? (
              <Button
                type="button"
                size="action"
                variant={allOperators ? "default" : "tonal-neutral"}
                aria-pressed={allOperators}
                onClick={() => setAllOperators((v) => !v)}
              >
                <MaterialSymbol name="cell_tower" size={18} />
                {t(`${K}.map.all_operators`)}
              </Button>
            ) : null}
            {tm.state && osm.available ? (
              <Button
                type="button"
                size="action"
                variant={tm.state.masts ? "default" : "tonal-neutral"}
                aria-pressed={tm.state.masts}
                disabled={mastsBusy}
                onClick={() => void toggleMasts()}
              >
                <MaterialSymbol name="location_on" size={18} />
                {t(`${K}.masts.toggle`)}
              </Button>
            ) : null}
            <Button
              type="button"
              size="action"
              variant={transitions ? "default" : "tonal-neutral"}
              aria-pressed={transitions !== null}
              onClick={() => {
                tr.setSelected(null);
                setTransitions(transitions ? null : { start: servingCellKey() });
              }}
            >
              <MaterialSymbol name="swap_horiz" size={18} />
              {t(`${K}.transitions.toggle`)}
            </Button>
            {modeHint ? <p className="text-on-surface-variant text-sm text-pretty">{modeHint}</p> : null}
          </div>
          {mode === "move_tower" && moving ? (
            <form
              className="flex flex-wrap items-center gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                void placePasted();
              }}
            >
              <Input
                value={coordDraft}
                onChange={(e) => setCoordDraft(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="54.68720, 25.27970"
                aria-label={t(`${K}.paste.label`, { tower: moving.name })}
                aria-invalid={coordDraft.trim() !== "" && !pasted}
                className="h-9 w-full max-w-72 text-sm"
              />
              <Button type="submit" size="action" variant="tonal-neutral" disabled={!pasted}>
                {t(`${K}.paste.save`)}
              </Button>
              <p className="text-on-surface-variant w-full text-sm text-pretty">
                {pasted
                  ? t(`${K}.paste.preview`, {
                      at: `${pasted.lat.toFixed(5)}, ${pasted.lon.toFixed(5)}`,
                      tower: moving.name,
                      distance: fmtDistance(distanceM(home ?? country ?? pasted, pasted)),
                      context: home ? "home" : country ? "country" : "plain",
                    })
                  : t(coordDraft.trim() !== "" ? `${K}.paste.invalid` : `${K}.paste.label`, { tower: moving.name })}
              </p>
            </form>
          ) : null}
          {shownEstimate ? (
            <div className="bg-surface-container flex flex-col gap-3 rounded-tile p-4" role="status">
              <p className="text-sm text-pretty">
                {shownEstimate.accuracyM !== null
                  ? t(`${K}.lookup.result`, { distance: fmtDistance(shownEstimate.accuracyM) })
                  : t(`${K}.lookup.result_plain`)}
              </p>
              <div className="flex flex-wrap gap-2.5">
                <Button type="button" size="action" onClick={() => void acceptEstimate()}>
                  {t(`${K}.lookup.use`)}
                </Button>
                <Button type="button" size="action" variant="ghost" onClick={() => setEstimate(null)}>
                  {t(`${K}.lookup.dismiss`)}
                </Button>
              </div>
            </div>
          ) : null}
          {offered.length > 0 && mode === "view" && !shownEstimate ? (
            <div className="bg-surface-container flex flex-col gap-3 rounded-tile p-4">
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold">{t(`${K}.masts.offer_title`, { tower: `${idLabel} ${servingId}` })}</h3>
                <p className="text-on-surface-variant text-sm text-pretty">
                  {match?.conflict
                    ? t(`${K}.masts.conflict_${match.conflict}`)
                    : t(`${K}.masts.${estimateAt ? "offer" : "offer_ring"}`)}
                </p>
              </div>
              <ol className="flex flex-col gap-2">
                {offered.map((c, i) => (
                  <li key={c.mast.osm} className="bg-surface flex flex-wrap items-center gap-x-3 gap-y-2 rounded-field px-3 py-2">
                    <span className="grid size-6 shrink-0 place-items-center rounded-sm bg-warning text-xs font-bold text-warning-foreground">{i + 1}</span>
                    <span className="flex min-w-0 flex-1 basis-40 flex-col">
                      <span className="truncate text-sm font-semibold">{mastName(c.mast)}</span>
                      <span className="text-on-surface-variant text-xs">
                        {[
                          c.fromEstimate !== null ? t(`${K}.masts.from_estimate`, { distance: fmtDistance(c.fromEstimate) }) : null,
                          c.fitsTa === null ? null : t(`${K}.masts.${c.fitsTa ? "fits" : "fits_not"}`),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    </span>
                    <Button type="button" size="action" variant="ghost" onClick={() => lookAt(c.mast)}>
                      {t(`${K}.masts.look`)}
                    </Button>
                    <Button type="button" size="action" variant="tonal-neutral" onClick={() => void placeTower(c.mast, "osm")}>
                      {t(`${K}.masts.confirm`)}
                    </Button>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {transitions ? <TransitionsPanel tr={tr} places={edgePlaces} net={netKey} /> : null}
          {!db ? (
            tm.isUpdating ? (
              <p role="status" className="text-on-surface-variant flex items-center gap-2 text-sm">
                <MaterialSymbol name="progress_activity" size={18} className="motion-safe:animate-spin" />
                {t(`${K}.map.loading_db`)}
              </p>
            ) : autoError ? (
              <div role="alert" className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-pretty">
                  {t(`${K}.db.errors.${autoError}`, { defaultValue: t(`${K}.db.errors.download_failed`) })}
                </p>
                <Button type="button" size="action" variant="tonal-neutral" onClick={() => void updateDb()}>
                  <MaterialSymbol name="refresh" size={18} />
                  {t(`${K}.condition.retry`)}
                </Button>
              </div>
            ) : null
          ) : tm.index ? (
            <p className="text-on-surface-variant text-sm text-pretty">
              {t(`${K}.map.shown`, { n: others.length + (serving ? 1 : 0) })}
              {servingId !== null && !towerAt ? ` ${t(`${K}.map.serving_missing`, { tower: `${idLabel} ${servingId}` })}` : ""}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 *:min-w-0 @3xl/main:grid-cols-2">
        <Card className={CARD}>
          <CardHeader className={PAD}>
            <CardTitle className="text-lg leading-tight">{t(`${K}.serving.title`)}</CardTitle>
            <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.serving.description`)}</CardDescription>
          </CardHeader>
          <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
            {servingId === null ? (
              <p className="text-on-surface-variant text-sm">{t(`${K}.serving.no_cell`)}</p>
            ) : (
              <>
                <Row label={t(`${K}.serving.tower`)}>
                  <span className="flex min-w-0 items-center gap-1">
                    <span className={ROW_VALUE}>{`${idLabel} ${servingId} · ${data?.network?.carrier || `${mcc}-${mnc}`}`}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="-my-2 -mr-2 shrink-0"
                      aria-label={t(`${K}.serving.copy_id`, { type: idLabel })}
                      onClick={() => void copyId()}
                    >
                      <MaterialSymbol name="content_copy" size={16} />
                    </Button>
                  </span>
                </Row>
                {data?.network?.type === "5G-NSA" ? <Row label={t(`${K}.serving.role`)} value={t(`${K}.serving.anchor`)} /> : null}
                <Row label={t(`${K}.serving.position`)}>
                  <Badge variant={source === "yours" ? "success" : source === "missing" ? "warning" : "info"}>
                    <MaterialSymbol name={source === "yours" ? "check_circle" : source === "missing" ? "warning" : "info"} size={12} />
                    {t(`${K}.serving.source.${source}`)}
                  </Badge>
                </Row>
                {matched && source === "mapped" && match?.fromEstimate != null ? (
                  <Row label={t(`${K}.serving.from_database`)} value={fmtDistance(match.fromEstimate)} />
                ) : null}
                <Row label={t(`${K}.serving.distance`)} value={dist !== null ? fmtDistance(dist) : ""} />
                <Row
                  label={t(`${K}.serving.measured`)}
                  value={taM !== null ? `${fmtDistance(taM)} (TA ${radio === "N" ? data?.nr?.ta : data?.lte?.ta})` : ""}
                />
                {agreement ? (
                  <Row label={t(`${K}.serving.check`)}>
                    <Badge variant={agreement === "agrees" ? "success" : "warning"}>
                      <MaterialSymbol name={agreement === "agrees" ? "check_circle" : "warning"} size={12} />
                      {t(`${K}.serving.agreement.${agreement}`)}
                    </Badge>
                  </Row>
                ) : null}
                <Row
                  label={t(`${K}.serving.azimuth`)}
                  value={bearing !== null ? `${Math.round(bearing)}° ${compassPoint(bearing)}` : ""}
                />
                <Row
                  label={t(`${K}.serving.compass`)}
                  value={bearing !== null ? `≈ ${Math.round(magneticBearing(bearing))}°` : ""}
                />
                {agreement === "off" ? (
                  <p className="text-on-surface-variant pt-1 text-sm text-pretty">{t(`${K}.serving.off_hint`)}</p>
                ) : null}
                {mcc !== null && mnc !== null ? (
                  <a
                    href={cellMapperUrl(mcc, mnc, radio === "N", matched ?? estimateAt, country)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary-on-surface inline-flex items-center gap-1 pt-2 text-sm font-medium underline-offset-4 hover:underline"
                  >
                    {t(`${K}.serving.cellmapper`)}
                    <MaterialSymbol name="open_in_new" size={14} />
                  </a>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>

        <Card className={CARD}>
          <CardHeader className={PAD}>
            <CardTitle className="text-lg leading-tight">{t(`${K}.db.title`)}</CardTitle>
            <CardDescription className="text-on-surface-variant text-sm">{t(`${K}.db.description`)}</CardDescription>
          </CardHeader>
          <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
            <Row label={t(`${K}.db.towers`)} value={db ? String(db.towers) : t(`${K}.db.none`)} />
            <Row label={t(`${K}.db.updated`)} value={db?.generated ? db.generated.slice(0, 10) : ""} />
            {db ? (
              <Row label={t(`${K}.db.source`)} value={db.source === "opencellid" ? t(`${K}.db.source_ocid`) : t(`${K}.db.source_mirror`)} />
            ) : null}
            {tm.state?.masts && osm.available ? (
              <Row
                label={t(`${K}.masts.row`)}
                value={
                  osm.masts.length > 0
                    ? `${osm.masts.length} (${osm.date})`
                    : t(`${K}.${osm.isLoading ? "db.updating" : osm.error === "no_region" ? "masts.no_region" : osm.error ? "masts.failed" : "db.none"}`)
                }
              />
            ) : null}
            <Row label={t(`${K}.db.corrections`)} value={String(Object.keys(tm.state?.overrides ?? {}).length)} />
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <Button type="button" size="action" onClick={() => void updateDb()} disabled={tm.isUpdating}>
                <MaterialSymbol name={tm.isUpdating ? "progress_activity" : "download"} size={18} className={tm.isUpdating ? "motion-safe:animate-spin" : undefined} />
                {tm.isUpdating ? t(`${K}.db.updating`) : db ? t(`${K}.db.update`) : t(`${K}.db.download`)}
              </Button>
              <input
                ref={importInput}
                type="file"
                accept=".csv,.json,.txt,text/csv,application/json"
                className="hidden"
                onChange={(e) => void importFile(e.target.files?.[0])}
              />
              <Button type="button" size="action" variant="tonal-neutral" disabled={importBusy} onClick={() => importInput.current?.click()}>
                <MaterialSymbol name="add" size={18} />
                {t(`${K}.import.action`)}
              </Button>
              {imported > 0 ? (
                <Button type="button" size="action" variant="ghost" disabled={importBusy} onClick={() => void removeImport()}>
                  {t(`${K}.import.remove`, { n: imported })}
                </Button>
              ) : null}
            </div>
            <p className="text-on-surface-variant pt-1 text-xs text-pretty">{t(`${K}.import.hint`)}</p>
            <p className="text-on-surface-variant pt-1 text-xs text-pretty">{t(`${K}.db.coverage_note`)}</p>
            <p className="text-on-surface-variant text-xs">{tm.state?.attribution}</p>
            <div className={cn(ROW, "mt-3")}>
              <span className={ROW_LABEL}>{t(`${K}.db.key`)}</span>
              {hasToken ? (
                <span className={ROW_VALUE}>{t(`${K}.db.key_set`)}</span>
              ) : (
                <Input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  placeholder="pk.…"
                  aria-label={t(`${K}.db.key`)}
                  className="bg-surface h-9 w-40 font-mono text-sm"
                />
              )}
            </div>
            <p className="text-on-surface-variant px-1 text-xs text-pretty">
              {t(`${K}.db.key_hint`)}{" "}
              <a
                href="https://opencellid.org/register.php"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-on-surface font-medium underline-offset-4 hover:underline"
              >
                opencellid.org
              </a>
            </p>
            <div className={cn(ROW, "mt-3")}>
              <span className={ROW_LABEL}>{t(`${K}.lookup.key`)}</span>
              {tm.state?.hasUnwired ? (
                <span className={ROW_VALUE}>{t(`${K}.db.key_set`)}</span>
              ) : (
                <Input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={unwiredDraft}
                  onChange={(e) => setUnwiredDraft(e.target.value)}
                  placeholder="pk.…"
                  aria-label={t(`${K}.lookup.key`)}
                  className="bg-surface h-9 w-40 font-mono text-sm"
                />
              )}
            </div>
            <p className="text-on-surface-variant px-1 text-xs text-pretty">
              {t(`${K}.lookup.key_hint`)}{" "}
              <a
                href="https://my.unwiredlabs.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-on-surface font-medium underline-offset-4 hover:underline"
              >
                unwiredlabs.com
              </a>
            </p>
            <div className="px-1 pt-1">
              {tm.state?.hasUnwired ? (
                <Button type="button" variant="ghost" size="action" disabled={tokenBusy} onClick={() => void clearUnwired()}>
                  {t(`${K}.lookup.key_remove`)}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="tonal-neutral"
                  size="action"
                  disabled={tokenBusy || !/^[A-Za-z0-9._-]{8,64}$/.test(unwiredDraft.trim())}
                  onClick={() => void saveUnwired()}
                >
                  {t(`${K}.lookup.key_save`)}
                </Button>
              )}
            </div>
          </CardContent>
          <CardFoot
            className={PAD}
            actions={
              hasToken ? (
                <Button type="button" variant="ghost" size="action" disabled={tokenBusy} onClick={() => void clearToken()}>
                  {t(`${K}.db.key_remove`)}
                </Button>
              ) : (
                <SaveButton
                  type="button"
                  size="action"
                  label={t(`${K}.db.key_save`)}
                  isSaving={tokenBusy}
                  saved={false}
                  disabled={!tokenValid || tokenBusy}
                  onClick={() => void saveToken()}
                />
              )
            }
          />
        </Card>
      </div>

      <OperatorLocationCard centre={towerAt && servingId !== null ? `${idLabel} ${servingId}` : null} />

      <Card className={CARD}>
        <CardHeader className={PAD}>
          <CardTitle className="text-lg leading-tight">{t(`${K}.scan.title`)}</CardTitle>
          <CardDescription className="text-on-surface-variant text-sm">
            {tm.state?.scan
              ? t(`${K}.scan.description_at`, {
                  time: new Date(tm.state.scan.at * 1000).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" }),
                })
              : t(`${K}.scan.description`)}
          </CardDescription>
        </CardHeader>
        <CardContent className={cn(PAD, "flex flex-col gap-[0.3125rem]")}>
          {scanned.length === 0 ? (
            <p className="text-on-surface-variant py-2 text-sm text-pretty">
              {t(`${K}.scan.empty`)}{" "}
              <Link href="/cellular/cell-scanner" className="text-primary-on-surface font-medium underline-offset-4 hover:underline">
                {t(`${K}.scan.open_scanner`)}
              </Link>
            </p>
          ) : (
            scanned.map((g) => {
              const d = home && g.at ? distanceM(home, g.at) : null;
              const b = home && g.at ? bearingDeg(home, g.at) : null;
              const selected = aimKey === g.key;
              return (
                <div
                  key={g.key}
                  className={cn(
                    "flex flex-col gap-2 rounded-card px-4 py-3 @2xl/card:flex-row @2xl/card:items-center @2xl/card:justify-between",
                    selected ? "bg-primary-container text-on-primary-container" : "bg-surface-container",
                  )}
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      <span className="truncate">{g.provider}</span>
                      <span className="text-[0.8125rem] font-medium tabular-nums opacity-80">
                        {kindOf(g.r, g.id)} {g.id}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {g.bands.map((band) => (
                        <Tag key={band} variant={g.r === "N" ? "nr" : "lte"}>
                          {g.r === "N" ? `n${band}` : `B${band}`}
                        </Tag>
                      ))}
                      <span className="text-xs font-semibold tabular-nums">{g.rsrp} dBm</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.8125rem] font-semibold tabular-nums">
                    {!g.at ? (
                      <Badge variant="muted">
                        <MaterialSymbol name="location_on" size={12} />
                        {t(`${K}.scan.not_in_db`)}
                      </Badge>
                    ) : d !== null && b !== null ? (
                      <>
                        <span>{fmtDistance(d)}</span>
                        <span>
                          {Math.round(b)}° {compassPoint(b)}
                        </span>
                        <span className="opacity-80">
                          {t(`${K}.scan.compass_short`, { deg: Math.round(magneticBearing(b)) })}
                        </span>
                      </>
                    ) : (
                      <span className="opacity-80">{t(`${K}.scan.set_home_first`)}</span>
                    )}
                    {g.at && home ? (
                      <Button
                        type="button"
                        size="action"
                        variant={selected ? "default" : "tonal-neutral"}
                        onClick={() => setAimKey(selected ? null : g.key)}
                        aria-pressed={selected}
                      >
                        <MaterialSymbol name="explore" size={18} />
                        {selected ? t(`${K}.scan.aiming`) : t(`${K}.scan.aim`)}
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
