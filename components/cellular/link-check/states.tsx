"use client";

import { useTranslation } from "react-i18next";

import { Card, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import { ConditionScreen } from "../condition-screen";
import {
  CARD_CONTENT,
  CARD_HEADER,
  CARD_SHELL,
  HERO_SHELL,
  NARROW_CELL,
  PORTS,
  BEAM,
  ROW,
  SHARE,
  SKELETON,
  STREAMS,
  WIDE_CELL,
} from "./shapes";

function HeaderGhost() {
  return (
    <CardHeader className={CARD_HEADER}>
      <Skeleton className={SKELETON.TITLE} />
      <Skeleton className={SKELETON.LINE} />
    </CardHeader>
  );
}

/** Mirrors the loaded composition: hero + findings, antennas + carriers, settings. */
export function LinkCheckSkeleton() {
  const { t } = useTranslation("cellular");
  return (
    <>
      <span className="sr-only">{t("link_check.states.loading")}</span>
      <div className={ROW} aria-hidden>
        <div className={WIDE_CELL}>
          <Card className={HERO_SHELL}>
            <HeaderGhost />
            <div className={CARD_CONTENT}>
              <Skeleton className={SKELETON.NUMERAL} />
              <div className={STREAMS.TALLIES}>
                <Skeleton className={SKELETON.TALLY} />
                <Skeleton className={SKELETON.TALLY} />
              </div>
              <Skeleton className={SKELETON.FOOT} />
            </div>
          </Card>
        </div>
        <div className={NARROW_CELL}>
          <Card className={CARD_SHELL}>
            <HeaderGhost />
            <div className={CARD_CONTENT}>
              <Skeleton className={SKELETON.FINDING} />
              <Skeleton className={SKELETON.FINDING} />
            </div>
          </Card>
        </div>
      </div>
      <div className={ROW} aria-hidden>
        <div className={WIDE_CELL}>
          <Card className={CARD_SHELL}>
            <HeaderGhost />
            <div className={PORTS.STACK}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className={SKELETON.PORT_ROW} />
              ))}
            </div>
          </Card>
        </div>
        <div className={NARROW_CELL}>
          <Card className={CARD_SHELL}>
            <HeaderGhost />
            <div className={CARD_CONTENT}>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className={SKELETON.CARRIER_ROW} />
              ))}
            </div>
          </Card>
        </div>
      </div>
      <div className={ROW} aria-hidden>
        <div className={WIDE_CELL}>
          <Card className={CARD_SHELL}>
            <HeaderGhost />
            <div className={CARD_CONTENT}>
              <Skeleton className={SKELETON.NUMERAL} />
              <div className={BEAM.STACK}>
                {[0, 1].map((i) => (
                  <Skeleton key={i} className={SKELETON.BEAM_ROW} />
                ))}
              </div>
            </div>
          </Card>
        </div>
        <div className={NARROW_CELL}>
          <Card className={CARD_SHELL}>
            <HeaderGhost />
            <div className={CARD_CONTENT}>
              <Skeleton className={SKELETON.NUMERAL} />
              <div className={SHARE.STACK}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className={SKELETON.SHARE_ROW} />
                ))}
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

export function LinkCheckError({ code, onRetry }: { code: string; onRetry: () => void }) {
  const { t } = useTranslation("cellular");
  return (
    <ConditionScreen
      tone="destructive"
      glyph="error"
      ariaRole="alert"
      title={t("link_check.states.error.title")}
      description={t(code === "modem_busy" ? "link_check.states.error.busy" : "link_check.states.error.generic")}
      onRetry={onRetry}
      retryLabel={t("link_check.states.retry")}
    />
  );
}

export function LinkCheckNoConnection() {
  const { t } = useTranslation("cellular");
  return (
    <ConditionScreen
      tone="neutral"
      glyph="signal_disconnected"
      ariaRole="status"
      title={t("link_check.states.none.title")}
      description={t("link_check.states.none.description")}
    />
  );
}
