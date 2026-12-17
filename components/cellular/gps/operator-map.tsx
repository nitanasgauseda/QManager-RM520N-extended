"use client";

import { useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";

import type { OperatorView } from "@/hooks/use-operator-view";

import { OPERATOR } from "./shapes";

// Same Leaflet setup as the track map; the overlay is redrawn and refitted on every new reading.

const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const LT_CENTER: [number, number] = [55.17, 23.88];
const M_PER_DEG = 111_320;

/** The two corners of a circle's bounding box; Leaflet's own needs a map with a view. */
const circleCorners = (lat: number, lon: number, r: number): [number, number][] => {
  const dLat = r / M_PER_DEG;
  const dLon = r / (M_PER_DEG * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  return [
    [lat - dLat, lon - dLon],
    [lat + dLat, lon + dLon],
  ];
};

const DOT = (cls: string, size: number) =>
  `<span class="block rounded-full border-2 border-white shadow ${cls}" style="width:${size}px;height:${size}px"></span>`;

export interface OperatorMapProps {
  view: OperatorView;
  ariaLabel: string;
}

export function OperatorMap(props: OperatorMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const overlay = useRef<Leaflet.LayerGroup | null>(null);
  const latest = useRef(props);

  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      if (cancelled || !el.current || map.current) return;
      const lf = (mod.default ?? mod) as typeof Leaflet;
      L.current = lf;
      const m = lf.map(el.current, { zoomControl: true, attributionControl: true });
      m.setView(LT_CENTER, 7);
      lf.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(m);
      overlay.current = lf.layerGroup().addTo(m);
      map.current = m;
      draw();
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    draw();
  }, [props.view]);

  function draw() {
    const lf = L.current;
    const m = map.current;
    const g = overlay.current;
    if (!lf || !m || !g) return;
    g.clearLayers();
    const { serving, neighbours, estimate, truth } = latest.current.view;
    const bounds: Leaflet.LatLngExpression[] = [];
    const t = serving.tower;

    if (t && serving.ring_m) {
      for (const r of [serving.ring_m.min, serving.ring_m.max]) {
        if (r <= 0) continue;
        lf.circle([t.lat, t.lon], {
          radius: r,
          weight: 1.5,
          dashArray: "6 6",
          className: "stroke-on-surface-variant",
          fill: false,
          interactive: false,
        }).addTo(g);
        bounds.push(...circleCorners(t.lat, t.lon, r));
      }
    }
    if (estimate) {
      const r = Math.max(estimate.radius_m, 30);
      lf.circle([estimate.lat, estimate.lon], {
        radius: r,
        weight: 2,
        className: "stroke-primary fill-primary",
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(g);
      bounds.push(...circleCorners(estimate.lat, estimate.lon, r));
    }
    for (const n of neighbours) {
      if (!n.tower) continue;
      lf.circleMarker([n.tower.lat, n.tower.lon], {
        radius: 6,
        weight: 1.5,
        className: "stroke-on-surface-variant fill-surface-container-high",
        fillOpacity: 0.95,
        interactive: false,
      }).addTo(g);
      bounds.push([n.tower.lat, n.tower.lon]);
    }
    if (t) {
      lf.marker([t.lat, t.lon], {
        interactive: false,
        keyboard: false,
        icon: lf.divIcon({ className: "", html: DOT("bg-primary", 20), iconSize: [20, 20], iconAnchor: [10, 10] }),
        zIndexOffset: 1000,
      }).addTo(g);
      bounds.push([t.lat, t.lon]);
    }
    if (truth) {
      lf.marker([truth.lat, truth.lon], {
        interactive: false,
        keyboard: false,
        icon: lf.divIcon({ className: "", html: DOT("bg-warning", 18), iconSize: [18, 18], iconAnchor: [9, 9] }),
        zIndexOffset: 900,
      }).addTo(g);
      bounds.push([truth.lat, truth.lon]);
    }
    if (bounds.length > 0) m.fitBounds(lf.latLngBounds(bounds), { padding: [32, 32], maxZoom: 16 });
  }

  return <div ref={el} role="region" aria-label={props.ariaLabel} className={OPERATOR.MAP} />;
}

export default OperatorMap;
