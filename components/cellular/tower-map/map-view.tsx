"use client";

import { useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";

import { isMotionReduced } from "@/lib/motion-preference";
import type { EdgeTone } from "@/lib/radio-events";
import type { LatLon } from "@/lib/tower-geo";

import { TONES } from "./transitions";

// Leaflet is imperative and touches `window` on import, so it loads inside an
// effect and the map is rebuilt from props, never from React state.

export type MapMode = "view" | "set_home" | "move_tower";
export type BaseLayer = "map" | "satellite";

export interface MapTower {
  key: string;
  at: LatLon;
  /** Plain text for the popup; escaped before it reaches the DOM. */
  label: string;
}

/** A database tower. There can be thousands, so its label is made only when the popup opens. */
export interface MapDot {
  key: string;
  at: LatLon;
  label: () => string;
}

/** One direction of observed cell changes. */
export interface MapArrow {
  key: string;
  from: LatLon;
  to: LatLon;
  tone: EdgeTone;
  /** The modem also went straight back: a violet mark. */
  quick: boolean;
  label: string;
}

export interface MapViewProps {
  home: LatLon | null;
  serving: (MapTower & { corrected: boolean }) | null;
  /** Always shown beside the serving tower, e.g. "Connected: eNB 180513". */
  servingTag: string;
  /** Every database tower to show; the map draws those in view. */
  others: MapDot[];
  /** Physical masts (OpenStreetMap): small squares, drawn like the dots. */
  masts: MapDot[];
  /** Masts offered as the serving tower: numbered. */
  candidates: MapTower[];
  /** Towers from the last Cell Scanner sweep. */
  scanned: MapTower[];
  /** The tower being aimed at: drawn as a dashed line from home. */
  aim: LatLon | null;
  /** A place to look at closely; a new object moves the map there. */
  focus: LatLon | null;
  /** An online estimate of the serving cell: a dashed circle, not a tower. */
  estimate: { at: LatLon; radiusM: number | null } | null;
  /** Timing-advance distance, metres: drawn as a ring around home. */
  taRadiusM: number | null;
  /** The "Cell transitions" layer; empty while it is off. */
  arrows: MapArrow[];
  /** Names the set of arrows: a new one is brought into view once. */
  arrowsOf: string;
  selectedArrow: string | null;
  onArrow: (key: string) => void;
  mode: MapMode;
  /** "move_tower" is about the serving tower itself, not one served before a handover. */
  canDrag: boolean;
  layer: BaseLayer;
  /** Fires for a map click in any mode but "view". */
  onMapClick: (p: LatLon) => void;
  /** Fires when the serving tower marker is dropped in "move_tower" mode. */
  onTowerDrag: (p: LatLon) => void;
  ariaLabel: string;
}

const LT_CENTER: [number, number] = [55.17, 23.88];

const TILES: Record<BaseLayer, { url: string; attribution: string; maxZoom: number }> = {
  map: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    maxZoom: 19,
  },
  satellite: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
    maxZoom: 19,
  },
};
const OCID_ATTRIBUTION =
  'Towers &copy; <a href="https://opencellid.org" target="_blank" rel="noreferrer">OpenCelliD</a> CC BY-SA 4.0';
const OSM_ATTRIBUTION =
  'Masts &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> ODbL';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const DOT = (cls: string, size: number) =>
  `<span class="block rounded-full border-2 border-white shadow ${cls}" style="width:${size}px;height:${size}px"></span>`;

const MAST = '<span class="block size-2.5 rotate-45 border-2 border-on-surface-variant bg-surface"></span>';

/** One dot per this many pixels, so a whole country stays readable and quick to draw. */
const DOT_GRID_PX = 14;

/** Half of the touch area: two opposite arrows bow this far apart, so their marks never cover each other. */
const LANE_PX = 22;

export function MapView(props: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const tiles = useRef<Leaflet.TileLayer | null>(null);
  const overlay = useRef<Leaflet.LayerGroup | null>(null);
  const dots = useRef<Leaflet.LayerGroup | null>(null);
  const lanes = useRef<Leaflet.LayerGroup | null>(null);
  const arrowPopup = useRef<Leaflet.Popup | null>(null);
  const arrowsFitted = useRef("");
  const dotPopup = useRef(false);
  const dotsFitted = useRef(false);
  const fitted = useRef(0);
  const aimed = useRef("");
  const focused = useRef<LatLon | null>(null);
  const estimated = useRef("");
  const servingKey = useRef("");
  const latest = useRef(props);

  useEffect(() => {
    latest.current = props;
  });

  // Create once.
  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      if (cancelled || !el.current || map.current) return;
      const lf = (mod.default ?? mod) as typeof Leaflet;
      L.current = lf;
      const m = lf.map(el.current, { zoomControl: true, attributionControl: true });
      m.setView(LT_CENTER, 7);
      m.attributionControl.addAttribution(OCID_ATTRIBUTION);
      m.on("click", (e: Leaflet.LeafletMouseEvent) => {
        if (latest.current.mode !== "view") latest.current.onMapClick({ lat: e.latlng.lat, lon: e.latlng.lng });
      });
      // Dots first: the overlay's lines and markers go on top of them.
      dots.current = lf.layerGroup().addTo(m);
      overlay.current = lf.layerGroup().addTo(m);
      lanes.current = lf.layerGroup().addTo(m);
      map.current = m;
      m.on("moveend", drawDots);
      // The arrows bow by pixels, so another zoom needs other curves.
      m.on("zoomend", drawArrows);
      draw();
      drawArrows();
      drawDots();
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // Base layer.
  useEffect(() => {
    const lf = L.current;
    const m = map.current;
    if (!lf || !m) return;
    tiles.current?.remove();
    const t = TILES[props.layer];
    tiles.current = lf.tileLayer(t.url, { attribution: t.attribution, maxZoom: t.maxZoom }).addTo(m);
  }, [props.layer]);

  // Overlay, redrawn from props on every render that changes them.
  useEffect(() => {
    draw();
  }, [props.home, props.serving, props.candidates, props.scanned, props.aim, props.estimate, props.taRadiusM, props.mode, props.canDrag]);

  useEffect(() => {
    dotPopup.current = false;
    drawDots();
  }, [props.others, props.masts, props.mode]);

  useEffect(() => {
    drawArrows();
  }, [props.arrows, props.selectedArrow, props.mode]);

  // The popup belongs to the arrow that was tapped.
  useEffect(() => {
    if (!props.selectedArrow) arrowPopup.current?.remove();
  }, [props.selectedArrow]);

  useEffect(() => {
    const lf = L.current;
    const m = map.current;
    if (!lf || !m) return;
    if (props.arrows.length === 0) {
      if (!props.arrowsOf) arrowsFitted.current = "";
      return;
    }
    const chosen = props.arrows.find((a) => a.key === props.selectedArrow);
    const aimedAt = `${props.arrowsOf}|${chosen?.key ?? ""}`;
    const fresh = !arrowsFitted.current.startsWith(`${props.arrowsOf}|`);
    const same = arrowsFitted.current === aimedAt;
    arrowsFitted.current = aimedAt;
    // Never on a mere redraw: the user may have moved the map since.
    if (same || (!fresh && !chosen)) return;
    const box = lf.latLngBounds((chosen ? [chosen] : props.arrows).flatMap((a) => [a.from, a.to].map((p) => [p.lat, p.lon] as [number, number])));
    if (!m.getBounds().contains(box)) m.fitBounds(box, { padding: [48, 48], maxZoom: 16, animate: !isMotionReduced() });
  }, [props.arrows, props.arrowsOf, props.selectedArrow]);

  const withMasts = props.masts.length > 0;
  useEffect(() => {
    if (withMasts) map.current?.attributionControl.addAttribution(OSM_ATTRIBUTION);
    else map.current?.attributionControl.removeAttribution(OSM_ATTRIBUTION);
  }, [withMasts]);

  useEffect(() => {
    if (!props.focus || props.focus === focused.current || !map.current) return;
    focused.current = props.focus;
    map.current.setView([props.focus.lat, props.focus.lon], 18);
  }, [props.focus]);

  function drawDots() {
    const lf = L.current;
    const m = map.current;
    const g = dots.current;
    // Opening a popup can pan the map; a redraw then would close it again.
    if (!lf || !m || !g || dotPopup.current) return;
    const { others } = latest.current;
    // Nothing else to look at yet: start with the area the towers cover.
    if (!dotsFitted.current && others.length > 0) {
      dotsFitted.current = true;
      if (fitted.current === 0) {
        m.fitBounds(lf.latLngBounds(others.map((o) => [o.at.lat, o.at.lon] as [number, number])), { animate: false });
      }
    }
    g.clearLayers();
    const view = m.getBounds().pad(0.1);
    const zoom = m.getZoom();
    const interactive = latest.current.mode === "view";
    const put = (list: MapDot[], mark: (at: [number, number]) => Leaflet.Marker | Leaflet.CircleMarker) => {
      const taken = new Set<string>();
      for (const o of list) {
        if (!view.contains([o.at.lat, o.at.lon])) continue;
        const px = m.project([o.at.lat, o.at.lon], zoom);
        const cell = `${Math.floor(px.x / DOT_GRID_PX)}|${Math.floor(px.y / DOT_GRID_PX)}`;
        if (taken.has(cell)) continue;
        taken.add(cell);
        mark([o.at.lat, o.at.lon])
          .bindPopup(() => escapeHtml(o.label()))
          .on("popupopen", () => {
            dotPopup.current = true;
          })
          .on("popupclose", () => {
            dotPopup.current = false;
            // Catch up on moves made meanwhile, unless this popup closed because the next one opens.
            setTimeout(drawDots, 0);
          })
          .addTo(g);
      }
    };
    put(latest.current.masts, (at) =>
      lf.marker(at, {
        interactive,
        keyboard: false,
        icon: lf.divIcon({ className: "", html: MAST, iconSize: [10, 10], iconAnchor: [5, 5] }),
      }),
    );
    put(others, (at) =>
      lf.circleMarker(at, {
        radius: 5,
        weight: 1.5,
        className: "stroke-on-surface-variant fill-surface-container-high",
        fillOpacity: 0.9,
        // While a place is being picked, a tap on a dot is a tap on the map.
        interactive,
      }),
    );
  }

  function drawArrows() {
    const lf = L.current;
    const m = map.current;
    const g = lanes.current;
    if (!lf || !m || !g) return;
    g.clearLayers();
    const { arrows, selectedArrow, mode } = latest.current;
    const used = new Map<string, number>();
    const laid = arrows.map((a) => {
      const p = m.latLngToLayerPoint([a.from.lat, a.from.lon]);
      const q = m.latLngToLayerPoint([a.to.lat, a.to.lon]);
      // Several sectors of the same two towers: one lane each. The way back bows to the other side by itself.
      const pair = `${a.from.lat},${a.from.lon}>${a.to.lat},${a.to.lon}`;
      const lane = used.get(pair) ?? 0;
      used.set(pair, lane + 1);
      const d = q.subtract(p);
      const len = Math.max(1, Math.hypot(d.x, d.y));
      const bow = 2 * LANE_PX * (1 + 2 * lane);
      const c = lf.point((p.x + q.x) / 2 - (d.y / len) * bow, (p.y + q.y) / 2 + (d.x / len) * bow);
      const at = (k: number) =>
        lf.point((1 - k) ** 2 * p.x + 2 * k * (1 - k) * c.x + k * k * q.x, (1 - k) ** 2 * p.y + 2 * k * (1 - k) * c.y + k * k * q.y);
      let pts = Array.from({ length: 41 }, (_, i) => at(i / 40));
      // Keep clear of the tower marks, unless the towers are too close on screen for that.
      const free = pts.filter((x) => x.distanceTo(p) > 15 && x.distanceTo(q) > 15);
      if (free.length > 8) pts = free;
      const end = pts[pts.length - 1];
      const back = end.subtract(pts[pts.length - 4]);
      const turn = Math.atan2(back.y, back.x);
      const wing = (by: number) => lf.point(end.x - 13 * Math.cos(turn + by), end.y - 13 * Math.sin(turn + by));
      return { a, line: pts, head: [wing(0.5), end, wing(-0.5)], mid: m.layerPointToLatLng(at(0.5)), deg: (Math.atan2(d.y, d.x) * 180) / Math.PI };
    });
    // The chosen arrow goes on top.
    laid.sort((x, y) => Number(x.a.key === selectedArrow) - Number(y.a.key === selectedArrow));
    for (const { a, line, head, mid, deg } of laid) {
      const tone = TONES[a.tone];
      const on = a.key === selectedArrow;
      const opacity = selectedArrow && !on ? 0.4 : 1;
      const interactive = mode === "view";
      const pick = () => {
        latest.current.onArrow(a.key);
        arrowPopup.current = lf.popup({ offset: [0, -8], maxWidth: 260 }).setLatLng(mid).setContent(escapeHtml(a.label)).openOn(m);
      };
      const path = (pts: Leaflet.Point[], o: Leaflet.PolylineOptions) =>
        lf.polyline(pts.map((x) => m.layerPointToLatLng(x)), { smoothFactor: 0, interactive: false, ...o }).addTo(g);
      const weight = on ? 6 : 4;
      // No outline on a faded arrow: it would outweigh the line itself.
      if (opacity === 1) for (const pts of [line, head]) path(pts, { weight: weight + 4, opacity, className: "stroke-surface" });
      path(line, { weight, opacity, dashArray: tone.dash, className: tone.stroke });
      path(head, { weight, opacity, className: tone.stroke });
      if (interactive) path(line, { weight: LANE_PX, opacity: 0, interactive }).on("click", pick);
      lf.marker(mid, {
        interactive,
        keyboard: false,
        opacity,
        zIndexOffset: on ? 950 : 700,
        icon: lf.divIcon({
          className: "",
          // Out of the tab order: the rows of the list do the same, without a hundred stops on the way to them.
          html:
            `<button type="button" tabindex="-1" aria-label="${escapeHtml(a.label)}" class="relative grid size-11 place-items-center rounded-full">` +
            `<span class="grid place-items-center rounded-full border-2 border-surface shadow ${on ? "size-8" : "size-6"} ${tone.chip}">` +
            `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${deg.toFixed(0)}deg)"><path d="M3 12h17M13 5l7 7-7 7"/></svg></span>` +
            (a.quick ? '<span class="absolute top-0.5 right-0.5 size-4 rounded-full border-2 border-surface bg-lte"></span>' : "") +
            "</button>",
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        }),
      })
        .on("click", pick)
        .addTo(g);
    }
  }

  function draw() {
    const lf = L.current;
    const m = map.current;
    const g = overlay.current;
    if (!lf || !m || !g) return;
    if (!tiles.current) {
      const t = TILES[latest.current.layer];
      tiles.current = lf.tileLayer(t.url, { attribution: t.attribution, maxZoom: t.maxZoom }).addTo(m);
    }
    g.clearLayers();
    const { home, serving, candidates, scanned, aim, estimate, taRadiusM, mode } = latest.current;

    for (const o of scanned) {
      lf.circleMarker([o.at.lat, o.at.lon], {
        radius: 7,
        weight: 2,
        className: "stroke-primary fill-primary-container",
        fillOpacity: 0.95,
        interactive: mode === "view",
      })
        .bindPopup(escapeHtml(o.label))
        .addTo(g);
    }

    candidates.forEach((o, i) => {
      lf.marker([o.at.lat, o.at.lon], {
        interactive: mode === "view",
        icon: lf.divIcon({
          className: "",
          html: `<span class="absolute inset-0 rotate-45 rounded-sm border-2 border-white bg-warning shadow"></span><span class="absolute inset-0 grid place-items-center text-xs font-bold text-warning-foreground">${i + 1}</span>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
        zIndexOffset: 800,
      })
        .bindPopup(escapeHtml(o.label))
        .addTo(g);
    });

    if (estimate) {
      const c: [number, number] = [estimate.at.lat, estimate.at.lon];
      const ring = lf
        .circle(c, {
          radius: Math.max(estimate.radiusM ?? 0, 50),
          weight: 2,
          dashArray: "4 6",
          className: "stroke-warning fill-warning",
          fillOpacity: 0.12,
          interactive: false,
        })
        .addTo(g);
      lf.circleMarker(c, { radius: 5, weight: 2, className: "stroke-warning fill-warning", fillOpacity: 1, interactive: false }).addTo(g);
      const sig = c.join();
      if (sig !== estimated.current) m.fitBounds(ring.getBounds(), { padding: [32, 32], maxZoom: 16 });
      estimated.current = sig;
    } else estimated.current = "";

    if (home && aim) {
      lf.polyline(
        [
          [home.lat, home.lon],
          [aim.lat, aim.lon],
        ],
        { weight: 3, dashArray: "8 6", className: "stroke-warning", interactive: false },
      ).addTo(g);
    }

    if (home && taRadiusM) {
      lf.circle([home.lat, home.lon], {
        radius: taRadiusM,
        weight: 2,
        dashArray: "6 6",
        className: "stroke-primary fill-primary",
        fillOpacity: 0.06,
        interactive: false,
      }).addTo(g);
    }

    if (home && serving) {
      lf.polyline(
        [
          [home.lat, home.lon],
          [serving.at.lat, serving.at.lon],
        ],
        { weight: 3, className: "stroke-primary", interactive: false },
      ).addTo(g);
    }

    if (serving) {
      const marker = lf
        .marker([serving.at.lat, serving.at.lon], {
          draggable: mode === "move_tower" && latest.current.canDrag,
          interactive: mode !== "set_home",
          keyboard: true,
          icon: lf.divIcon({
            className: "",
            html:
              `<span class="absolute inset-0 rounded-full motion-safe:animate-ping opacity-60 ${serving.corrected ? "bg-success" : "bg-primary"}"></span>` +
              `<span class="absolute inset-0 grid place-items-center">${DOT(serving.corrected ? "bg-success" : "bg-primary", 26)}</span>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13],
          }),
          zIndexOffset: 1000,
        })
        .bindPopup(escapeHtml(serving.label))
        .addTo(g);
      if (mode === "view") {
        marker.bindTooltip(escapeHtml(latest.current.servingTag), {
          permanent: true,
          direction: "top",
          offset: [0, -14],
          className: "font-semibold",
        });
      }
      marker.on("dragend", () => {
        const p = marker.getLatLng();
        latest.current.onTowerDrag({ lat: p.lat, lon: p.lng });
      });
    }

    if (home) {
      lf.marker([home.lat, home.lon], {
        interactive: false,
        icon: lf.divIcon({
          className: "",
          html: DOT("bg-warning", 18),
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        zIndexOffset: 900,
      }).addTo(g);
    }

    // Refit when a new kind of point appears (home or tower), or when the modem moved to a tower out of view;
    // never on a mere redraw.
    const moved =
      mode === "view" &&
      !!serving &&
      servingKey.current !== "" &&
      servingKey.current !== serving.key &&
      !m.getBounds().contains([serving.at.lat, serving.at.lon]);
    if (serving) servingKey.current = serving.key;
    const pts: [number, number][] = [];
    if (home) pts.push([home.lat, home.lon]);
    if (serving) pts.push([serving.at.lat, serving.at.lon]);
    if (pts.length > fitted.current || moved) {
      // Before the move: it fires "moveend", where drawDots reads this to leave the view alone.
      fitted.current = pts.length;
      if (pts.length === 2) m.fitBounds(pts, { padding: [48, 48], maxZoom: 16 });
      else m.setView(pts[pts.length - 1], 14);
    }
    const aimSig = home && aim ? `${aim.lat},${aim.lon}` : "";
    if (aimSig && aimSig !== aimed.current && home && aim) {
      m.fitBounds(
        [
          [home.lat, home.lon],
          [aim.lat, aim.lon],
        ],
        { padding: [48, 48], maxZoom: 16 },
      );
    }
    aimed.current = aimSig;
    m.getContainer().style.cursor = mode === "view" ? "" : "crosshair";
  }

  return (
    <div
      ref={el}
      role="region"
      aria-label={props.ariaLabel}
      className="isolate z-0 h-[22rem] w-full overflow-hidden rounded-card @3xl/main:h-[32rem]"
    />
  );
}

export default MapView;
