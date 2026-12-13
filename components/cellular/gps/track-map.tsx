"use client";

import { useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";

import type { GnssHome, GnssTrackPoint } from "@/hooks/use-gnss";

import { TRACK, TRACK_TONE, type TrackTone } from "./shapes";

// Same Leaflet setup as the tower map: loaded in an effect, overlay redrawn from props.

const LT_CENTER: [number, number] = [55.17, 23.88];
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface TrackMapProps {
  /** Changes when a different day is shown; the map refits only then. */
  dayKey: string;
  points: GnssTrackPoint[];
  home: GnssHome | null;
  toneOf: (p: GnssTrackPoint) => TrackTone;
  /** Plain-text popup lines for one point; escaped before they reach the DOM. */
  describe: (p: GnssTrackPoint) => string[];
  ariaLabel: string;
}

export function TrackMap(props: TrackMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const overlay = useRef<Leaflet.LayerGroup | null>(null);
  const fittedKey = useRef("");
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
  }, [props.points, props.home, props.dayKey]);

  function draw() {
    const lf = L.current;
    const m = map.current;
    const g = overlay.current;
    if (!lf || !m || !g) return;
    g.clearLayers();
    const { points, home, toneOf, describe, dayKey } = latest.current;

    if (points.length > 1) {
      lf.polyline(
        points.map((p) => [p.lat, p.lon] as [number, number]),
        { weight: 2, className: "stroke-on-surface-variant", opacity: 0.6, interactive: false },
      ).addTo(g);
    }
    for (const p of points) {
      lf.circleMarker([p.lat, p.lon], {
        radius: 4,
        weight: 1,
        className: TRACK_TONE[toneOf(p)].stroke,
        fillOpacity: 0.95,
      })
        .bindPopup(describe(p).map(escapeHtml).join("<br>"))
        .addTo(g);
    }
    if (home) {
      lf.marker([home.lat, home.lon], {
        interactive: false,
        icon: lf.divIcon({
          className: "",
          html: '<span class="block size-[18px] rounded-full border-2 border-white bg-warning shadow"></span>',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        zIndexOffset: 900,
      }).addTo(g);
    }

    if (dayKey !== fittedKey.current && points.length > 0) {
      const bounds = lf.latLngBounds(points.map((p) => [p.lat, p.lon] as [number, number]));
      m.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
      fittedKey.current = dayKey;
    }
  }

  return <div ref={el} role="region" aria-label={props.ariaLabel} className={TRACK.MAP} />;
}

export default TrackMap;
