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
import { useTowerMap, type CellEstimate } from "@/hooks/use-tower-map";
import {
  bearingDeg,
  cellMapperUrl,
  compassPoint,
  distanceM,
  LTE_TA_STEP_M,
  magneticBearing,
  taAgreement,
  towerIdFromCell,
  towerKey,
  type LatLon,
} from "@/lib/tower-geo";
import { Tag } from "@/components/ui/tag";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { calculateLteDistance, calculateNrDistance } from "@/types/modem-status";

import type { BaseLayer, MapDot, MapMode, MapTower } from "./map-view";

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

  const plmn = simPlmnFromImsi(data?.device?.imsi);
  const mcc = plmn?.mcc ?? null;
  const mnc = plmn?.mncs[0] ?? null;
  const tm = useTowerMap(mcc);

  const [mode, setMode] = useState<MapMode>("view");
  const [aimKey, setAimKey] = useState<string | null>(null);
  const [layer, setLayer] = useState<BaseLayer>("map");
  const [allOperators, setAllOperators] = useState(false);

  // Serving cell identity: the NR gNB in SA, the LTE eNB otherwise (NSA anchors on LTE).
  const isSA = data?.network?.type === "5G-SA";
  const radio: "L" | "N" = isSA && data?.nr?.enodeb_id ? "N" : "L";
  const servingId = radio === "N" ? (data?.nr?.enodeb_id ?? null) : (data?.lte?.enodeb_id ?? null);
  const taKm = radio === "N" ? calculateNrDistance(data?.nr?.ta ?? null) : calculateLteDistance(data?.lte?.ta ?? null);
  const taM = taKm !== null ? taKm * 1000 : null;
  const key = mcc !== null && mnc !== null && servingId !== null ? towerKey(mcc, mnc, servingId) : null;

  const home = tm.state?.home ?? null;
  const override = key ? tm.state?.overrides[key] : undefined;
  const row = useMemo(
    () => tm.index?.towers.find((r) => r.r === radio && r.m === mnc && r.e === servingId) ?? null,
    [tm.index, radio, mnc, servingId],
  );
  const towerAt: LatLon | null = override ?? (row ? { lat: row.la, lon: row.lo } : null);
  const source: "yours" | "database" | "missing" = override ? "yours" : row ? "database" : "missing";

  const dist = home && towerAt ? distanceM(home, towerAt) : null;
  const bearing = home && towerAt ? bearingDeg(home, towerAt) : null;
  const agreement = dist !== null && taM !== null ? taAgreement(dist, taM) : null;
  const idLabel = radio === "N" ? "gNB" : "eNB";

  const towerLabel = (id: number, at: LatLon, prefix: string = idLabel) => {
    if (!home) return `${prefix} ${id}`;
    const b = bearingDeg(home, at);
    return `${prefix} ${id} · ${fmtDistance(distanceM(home, at))} · ${Math.round(b)}° ${compassPoint(b)}`;
  };

  const serving = useMemo(
    () =>
      towerAt && servingId !== null && key
        ? { key, at: towerAt, label: towerLabel(servingId, towerAt), corrected: source === "yours" }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [towerAt?.lat, towerAt?.lon, servingId, key, source, home?.lat, home?.lon],
  );

  // Every tower of the index, wherever the user is: no location and no known serving tower needed.
  const others: MapDot[] = useMemo(() => {
    if (!tm.index || mnc === null || mcc === null) return [];
    return tm.index.towers
      .filter((r) => (allOperators || r.m === mnc) && !(r.m === mnc && r.r === radio && r.e === servingId))
      .map((r) => {
        const k = towerKey(mcc, r.m, r.e);
        const at = tm.state?.overrides[k] ?? { lat: r.la, lon: r.lo };
        const id = r.r === "N" ? "gNB" : "eNB";
        return {
          key: `${r.r}-${k}`,
          at,
          label: () => towerLabel(r.e, at, r.m === mnc ? id : `${mcc}-${String(r.m).padStart(2, "0")} ${id}`),
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tm.index, tm.state?.overrides, mnc, mcc, radio, servingId, allOperators, home?.lat, home?.lon]);

  // Towers from the last Cell Scanner sweep, located through the same index and corrections.
  const indexMap = useMemo(() => {
    const m = new Map<string, { lat: number; lon: number }>();
    for (const r of tm.index?.towers ?? []) m.set(`${r.r}|${r.m}|${r.e}`, { lat: r.la, lon: r.lo });
    return m;
  }, [tm.index]);

  const scanned: ScannedTower[] = useMemo(() => {
    const cells = tm.state?.scan?.cells ?? [];
    if (mcc === null) return [];
    const groups = new Map<string, ScannedTower>();
    for (const c of cells) {
      if (c.mcc !== mcc || !c.cell) continue;
      const r: "L" | "N" = c.type === "NR5G" ? "N" : "L";
      const id = towerIdFromCell(r, c.cell);
      const k = `${r}-${towerKey(mcc, c.mnc, id)}`;
      const g = groups.get(k) ?? { key: k, r, mnc: c.mnc, id, provider: c.provider, bands: [], rsrp: c.rsrp, at: null };
      if (c.band && !g.bands.includes(c.band)) g.bands.push(c.band);
      if (c.rsrp > g.rsrp) g.rsrp = c.rsrp;
      groups.set(k, g);
    }
    const out = [...groups.values()];
    for (const g of out) {
      g.bands.sort((a, b) => a - b);
      g.at = tm.state?.overrides[towerKey(mcc, g.mnc, g.id)] ?? indexMap.get(`${g.r}|${g.mnc}|${g.id}`) ?? null;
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
          label: `${g.provider} · ${towerLabel(g.id, g.at!, g.r === "N" ? "gNB" : "eNB")} · ${g.rsrp} dBm`,
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scanned, home?.lat, home?.lon],
  );
  const aim = scanned.find((g) => g.key === aimKey && g.at)?.at ?? null;

  // --- Handlers (each finished mutation toasts once) ---------------------------
  const onMapClick = async (p: LatLon) => {
    if (mode === "set_home") {
      const r = await tm.saveHome(p);
      if (r.ok) toast.success(t(`${K}.toast.home_saved`));
      else toast.error(t(`${K}.toast.save_failed`));
      setMode("view");
    } else if (mode === "move_tower" && key) {
      await placeTower(p);
    }
  };
  const placeTower = async (p: LatLon) => {
    if (!key) return false;
    const r = await tm.setOverride(key, p);
    if (r.ok) toast.success(t(`${K}.toast.tower_saved`));
    else toast.error(t(`${K}.toast.save_failed`));
    setMode("view");
    return r.ok;
  };
  const resetTower = async () => {
    if (!key) return;
    const r = await tm.clearOverride(key);
    if (r.ok) toast.success(t(`${K}.toast.tower_reset`));
    else toast.error(t(`${K}.toast.save_failed`));
  };
  const updateDb = async () => {
    const r = await tm.updateDb();
    if (r.ok) toast.success(t(`${K}.toast.db_updated`));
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
    if (await placeTower(shownEstimate.at)) setEstimate(null);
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
  const autoTried = useRef(false);
  const hasToken = tm.state?.hasToken === true;
  const dbBuilt = tm.state?.databases.find((d) => d.mcc === mcc)?.built ?? null;
  const { updateDb: tmUpdateDb, isUpdating } = tm;
  const stateLoaded = tm.state !== null;
  const [autoError, setAutoError] = useState<string | null>(null);
  useEffect(() => {
    if (autoTried.current || !stateLoaded || mcc === null || isUpdating) return;
    // No database yet: fetch it, or the map stays empty. Otherwise only a stale one, and only with a key.
    if (dbBuilt !== null && (!hasToken || Date.now() / 1000 - dbBuilt <= AUTO_REFRESH_S)) return;
    autoTried.current = true;
    const first = dbBuilt === null;
    void tmUpdateDb().then((r) => {
      if (first && !r.ok) setAutoError(r.code ?? "download_failed");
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
          <MapView
            home={home}
            serving={serving}
            servingTag={t(`${K}.map.connected`, { tower: `${idLabel} ${servingId}` })}
            others={others}
            scanned={scannedOnMap}
            aim={aim}
            estimate={mapEstimate}
            taRadiusM={taM}
            mode={mode}
            layer={layer}
            onMapClick={(p) => void onMapClick(p)}
            onTowerDrag={(p) => void placeTower(p)}
            ariaLabel={t(`${K}.map.aria`)}
          />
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
                onClick={() => setMode(mode === "move_tower" ? "view" : "move_tower")}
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
            {modeHint ? <p className="text-on-surface-variant text-sm text-pretty">{modeHint}</p> : null}
          </div>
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
                <Row label={t(`${K}.serving.tower`)} value={`${idLabel} ${servingId} · ${data?.network?.carrier || `${mcc}-${mnc}`}`} />
                <Row label={t(`${K}.serving.position`)}>
                  <Badge variant={source === "yours" ? "success" : source === "database" ? "info" : "warning"}>
                    <MaterialSymbol name={source === "yours" ? "check_circle" : source === "database" ? "info" : "warning"} size={12} />
                    {t(`${K}.serving.source.${source}`)}
                  </Badge>
                </Row>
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
                    href={cellMapperUrl(mcc, mnc, towerAt ?? home ?? { lat: 55.17, lon: 23.88 }, radio === "N")}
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
            <Row label={t(`${K}.db.corrections`)} value={String(Object.keys(tm.state?.overrides ?? {}).length)} />
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <Button type="button" size="action" onClick={() => void updateDb()} disabled={tm.isUpdating}>
                <MaterialSymbol name={tm.isUpdating ? "progress_activity" : "download"} size={18} className={tm.isUpdating ? "motion-safe:animate-spin" : undefined} />
                {tm.isUpdating ? t(`${K}.db.updating`) : db ? t(`${K}.db.update`) : t(`${K}.db.download`)}
              </Button>
            </div>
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
                        {g.r === "N" ? "gNB" : "eNB"} {g.id}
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
