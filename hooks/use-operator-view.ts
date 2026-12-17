"use client";

import { arr, num, obj, str, useCgiResource } from "./use-cgi-resource";

// What the operator can work out about your position. GET only, loaded on demand.

export interface OvPoint {
  lat: number;
  lon: number;
}
export interface OvTower extends OvPoint {
  source: string | null;
}
export type OvMethod = "ta_ring" | "ta_ring+neighbours" | "tower_only";
export interface OperatorView {
  serving: {
    cell: number | null;
    pci: number | null;
    earfcn: number | null;
    tower: OvTower | null;
    ta: number | null;
    ring_m: { min: number; max: number } | null;
  };
  neighbours: { pci: number | null; earfcn: number | null; rsrp: number | null; tower: OvTower | null }[];
  estimate: (OvPoint & { radius_m: number; method: OvMethod }) | null;
  truth: (OvPoint & { source: "gps" | "home" }) | null;
  error_m: number | null;
}

function point(v: unknown): OvPoint | null {
  const o = obj(v);
  const lat = num(o?.lat);
  const lon = num(o?.lon);
  return lat !== null && lon !== null ? { lat, lon } : null;
}
const tower = (v: unknown): OvTower | null => {
  const p = point(v);
  return p ? { ...p, source: str(obj(v)?.source) } : null;
};

function parse(json: Record<string, unknown>): OperatorView {
  const sv = obj(json.serving) ?? {};
  const ring = obj(sv.ring_m);
  const est = obj(json.estimate);
  const estP = point(est);
  const tr = obj(json.truth);
  const trP = point(tr);
  const method = est?.method;
  return {
    serving: {
      cell: num(sv.cell),
      pci: num(sv.pci),
      earfcn: num(sv.earfcn),
      tower: tower(sv.tower),
      ta: num(sv.ta),
      ring_m: ring && num(ring.min) !== null && num(ring.max) !== null ? { min: num(ring.min)!, max: num(ring.max)! } : null,
    },
    neighbours: arr(json.neighbours).map((n) => ({
      pci: num(n.pci),
      earfcn: num(n.earfcn),
      rsrp: num(n.rsrp),
      tower: tower(n.tower),
    })),
    estimate:
      est && estP
        ? {
            ...estP,
            radius_m: num(est.radius_m) ?? 0,
            method: method === "ta_ring" || method === "ta_ring+neighbours" ? method : "tower_only",
          }
        : null,
    truth: tr && trP ? { ...trP, source: tr.source === "gps" ? "gps" : "home" } : null,
    error_m: num(json.error_m),
  };
}

export function useOperatorView() {
  return useCgiResource("/cgi-bin/quecmanager/cellular/operator_view.sh", parse, { lazy: true });
}
