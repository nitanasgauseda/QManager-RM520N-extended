"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useLinkCheck } from "@/hooks/use-link-check";
import { useSpeedtest } from "@/hooks/use-speedtest";

import { CellularPageHeader } from "../page-header";
import { AntennasCard, CarriersCard, FindingsCard, SettingsCard } from "./detail-cards";
import { computeFindings } from "./findings";
import { QosCard } from "./qos-card";
import { BeamsCard, RadioCard, ShareCard } from "./radio-cards";
import { NARROW_CELL, PAGE_SHELL, ROW, WIDE_CELL } from "./shapes";
import { LinkCheckError, LinkCheckNoConnection, LinkCheckSkeleton } from "./states";
import { StreamsCard } from "./streams-card";

export default function LinkCheck() {
  const { t } = useTranslation("cellular");
  const speedtest = useSpeedtest();
  const link = useLinkCheck({ loadActive: speedtest.phase === "download" });
  const { snapshot, settings, load, loadShare } = link;

  const findings = useMemo(
    () => (snapshot ? computeFindings(snapshot, settings, load, loadShare) : []),
    [snapshot, settings, load, loadShare],
  );

  let body: React.ReactNode;
  if (!snapshot) {
    body = link.error ? (
      <LinkCheckError code={link.error} onRetry={() => void link.retry()} />
    ) : (
      <LinkCheckSkeleton />
    );
  } else if (snapshot.rat === "none") {
    body = <LinkCheckNoConnection />;
  } else {
    body = (
      <>
        <div className={ROW}>
          <div className={WIDE_CELL}>
            <StreamsCard
              snapshot={snapshot}
              session={link.session}
              load={load}
              onReset={link.resetTallies}
              onLoadStart={link.resetLoad}
              speedtest={speedtest}
            />
          </div>
          <div className={NARROW_CELL}>
            <FindingsCard findings={findings} />
          </div>
        </div>
        <div className={ROW}>
          <div className={WIDE_CELL}>
            <AntennasCard snapshot={snapshot} />
          </div>
          <div className={NARROW_CELL}>
            <CarriersCard snapshot={snapshot} />
          </div>
        </div>
        {snapshot.rat === "LTE" ? (
          <>
            <div className={ROW}>
              <div className={WIDE_CELL}>
                <ShareCard snapshot={snapshot} loadShare={loadShare} />
              </div>
              <div className={NARROW_CELL}>
                <RadioCard snapshot={snapshot} />
              </div>
            </div>
            <SettingsCard settings={settings} />
          </>
        ) : (
          <>
            <div className={ROW}>
              <div className={WIDE_CELL}>
                <BeamsCard snapshot={snapshot} changes={link.beamChanges} onResetChanges={link.resetBeamChanges} />
              </div>
              <div className={NARROW_CELL}>
                <ShareCard snapshot={snapshot} loadShare={loadShare} />
              </div>
            </div>
            <div className={ROW}>
              <div className={WIDE_CELL}>
                <SettingsCard settings={settings} />
              </div>
              <div className={NARROW_CELL}>
                <RadioCard snapshot={snapshot} />
              </div>
            </div>
          </>
        )}
        <QosCard core={snapshot.rat === "SA" ? "5gs" : "eps"} />
      </>
    );
  }

  return (
    <div className={PAGE_SHELL}>
      <CellularPageHeader title={t("link_check.page.title")} description={t("link_check.page.description")} />
      {body}
    </div>
  );
}
