"use client";

import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { useGnss } from "@/hooks/use-gnss";
import { cn } from "@/lib/utils";

import { CellularPageHeader } from "../page-header";
import { GpsCard, GpsCardSkeleton } from "./gps-card";
import { InterferenceCard, InterferenceCardSkeleton } from "./interference-card";
import { LocationCard, LocationCardSkeleton } from "./location-card";
import { OperatorCard } from "./operator-card";
import { CardHead, K } from "./parts";
import { SatellitesCard, SatellitesCardSkeleton } from "./satellites-card";
import {
  ACTION_GLYPH_SIZE,
  BADGE_GLYPH_SIZE,
  ERROR_BODY,
  GRID_ROW,
  HERO_CARD,
  HERO_PAD,
  NARROW_CELL,
  PAGE_SHELL,
  WIDE_CELL,
} from "./shapes";
import { TrackCard, TrackCardSkeleton } from "./track-card";

export default function GpsPage() {
  const { t } = useTranslation("cellular");
  const g = useGnss();
  const { state } = g;

  let body: React.ReactNode;
  if (state) {
    body = (
      <>
        <div className={GRID_ROW}>
          <div className={WIDE_CELL}>
            <GpsCard state={state} stale={g.error !== null} save={g.save} setPower={g.setPower} />
          </div>
          <div className={NARROW_CELL}>
            <SatellitesCard state={state} />
          </div>
        </div>
        <div className={GRID_ROW}>
          <div className={WIDE_CELL}>
            <InterferenceCard state={state} save={g.save} />
          </div>
          <div className={NARROW_CELL}>
            <LocationCard state={state} save={g.save} setHome={g.setHome} />
          </div>
        </div>
        <TrackCard state={state} save={g.save} clearTrack={g.clearTrack} loadTrack={g.loadTrack} />
      </>
    );
  } else if (g.isLoading) {
    body = (
      <>
        <div className={GRID_ROW}>
          <div className={WIDE_CELL}>
            <GpsCardSkeleton />
          </div>
          <div className={NARROW_CELL}>
            <SatellitesCardSkeleton />
          </div>
        </div>
        <div className={GRID_ROW}>
          <div className={WIDE_CELL}>
            <InterferenceCardSkeleton />
          </div>
          <div className={NARROW_CELL}>
            <LocationCardSkeleton />
          </div>
        </div>
        <TrackCardSkeleton />
      </>
    );
  } else {
    body = (
      <Card className={HERO_CARD}>
        <CardHead title={t(`${K}.receiver.title`)} description={t(`${K}.receiver.description`)} pad={HERO_PAD} />
        <CardContent className={cn(HERO_PAD, ERROR_BODY)}>
          <Badge variant="destructive">
            <MaterialSymbol name="error" size={BADGE_GLYPH_SIZE} />
            {t(`${K}.load_failed`)}
          </Badge>
          <Button type="button" variant="tonal-neutral" size="action" onClick={() => void g.refresh()}>
            <MaterialSymbol name="refresh" size={ACTION_GLYPH_SIZE} />
            {t(`${K}.retry`)}
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className={PAGE_SHELL}>
      <CellularPageHeader title={t(`${K}.page.title`)} description={t(`${K}.page.description`)} />
      {body}
      <OperatorCard />
    </div>
  );
}
