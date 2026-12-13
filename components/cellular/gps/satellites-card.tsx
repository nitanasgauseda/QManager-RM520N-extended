"use client";

import { useTranslation } from "react-i18next";

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { GNSS_CONSTELLATIONS, type GnssConstellation, type GnssState } from "@/hooks/use-gnss";
import { cn } from "@/lib/utils";

import { CardHead, K } from "./parts";
import { BODY, CARD_PAD, NOTE, PEER_CARD, SATS, SKELETON, SNR_FULL_SCALE } from "./shapes";

/** Constellation names are proper nouns; the same in every language. */
const SYSTEM_NAME: Record<GnssConstellation, string> = {
  gps: "GPS",
  galileo: "Galileo",
  glonass: "GLONASS",
  beidou: "BeiDou",
  qzss: "QZSS",
};
/** One-letter prefix for a satellite id, as receivers print it. */
const SYSTEM_PREFIX: Record<GnssConstellation, string> = { gps: "G", galileo: "E", glonass: "R", beidou: "C", qzss: "J" };

function systemKey(sys: string): GnssConstellation | null {
  const s = sys.toLowerCase();
  if (s === "gp" || s.startsWith("gps")) return "gps";
  if (s === "ga" || s.startsWith("gal")) return "galileo";
  if (s === "gl" || s.startsWith("glo")) return "glonass";
  if (s === "gb" || s === "bd" || s.startsWith("bei")) return "beidou";
  if (s === "gq" || s.startsWith("qz")) return "qzss";
  return null;
}

const SKELETON_ROWS = 6;

export function SatellitesCard({ state }: { state: GnssState }) {
  const { t } = useTranslation("cellular");
  const on = state.config.enabled;
  const status = state.status;
  const counts = status?.constellations;
  const visible = counts ? GNSS_CONSTELLATIONS.filter((k) => counts[k] > 0) : [];
  const sats = [...(status?.sats ?? [])].sort((a, b) => (b.snr ?? -1) - (a.snr ?? -1));

  return (
    <Card className={PEER_CARD}>
      <CardHead title={t(`${K}.satellites.title`)} description={t(`${K}.satellites.description`)} pad={CARD_PAD} />
      <CardContent className={cn(CARD_PAD, BODY)}>
        {!on ? (
          <p className={NOTE}>{t(`${K}.satellites.off`)}</p>
        ) : sats.length === 0 && visible.length === 0 ? (
          <div className={SATS.EMPTY}>
            <span className={SATS.EMPTY_TITLE}>{t(`${K}.satellites.empty_title`)}</span>
            <span className={NOTE}>{t(`${K}.satellites.empty_hint`)}</span>
          </div>
        ) : (
          <>
            {visible.length > 0 ? (
              <div className={SATS.TAGS}>
                {visible.map((k) => (
                  <Tag key={k} variant="neutral">
                    {SYSTEM_NAME[k]} <span className={SATS.TAG_COUNT}>{counts?.[k]}</span>
                  </Tag>
                ))}
              </div>
            ) : null}
            <div className={SATS.LIST} role="list" aria-label={t(`${K}.satellites.list_label`)}>
              {sats.map((s) => {
                const key = systemKey(s.sys);
                const id = `${key ? SYSTEM_PREFIX[key] : s.sys.slice(0, 2).toUpperCase()}${s.prn}`;
                const pct = s.snr === null ? null : Math.max(4, Math.min(100, (s.snr / SNR_FULL_SCALE) * 100));
                return (
                  <div key={`${s.sys}-${s.prn}`} className={SATS.ROW} role="listitem">
                    <span className={SATS.ID} title={key ? SYSTEM_NAME[key] : s.sys}>
                      {id}
                    </span>
                    <span className={SATS.TRACK} aria-hidden="true">
                      {pct !== null ? <span className={SATS.FILL} style={{ width: `${pct}%` }} /> : null}
                    </span>
                    <span className={SATS.VALUE}>
                      {s.snr === null ? (
                        <span className="text-on-surface-variant">—</span>
                      ) : (
                        t(`${K}.satellites.snr_value`, { v: Math.round(s.snr) })
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function SatellitesCardSkeleton() {
  const { t } = useTranslation("cellular");
  return (
    <Card className={PEER_CARD} aria-hidden="true">
      <CardHead title={t(`${K}.satellites.title`)} description={t(`${K}.satellites.description`)} pad={CARD_PAD} />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={SATS.TAGS}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className={SKELETON.TAG} />
          ))}
        </div>
        <div className={SATS.LIST}>
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <div key={i} className={SATS.ROW}>
              <Skeleton className={SKELETON.SAT_ID} />
              <Skeleton className={SKELETON.SAT_BAR} />
              <Skeleton className={SKELETON.SAT_VALUE} />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
