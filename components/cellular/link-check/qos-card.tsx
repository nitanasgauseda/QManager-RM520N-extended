"use client";

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useQos, type QosChange, type QosCore, type QosReading } from "@/hooks/use-qos";
import { cn } from "@/lib/utils";

import { CARD_CONTENT, CARD_DESCRIPTION, CARD_HEADER, CARD_SHELL, CARD_TITLE, KEY_LABEL, QOS, SKELETON } from "./shapes";

const K = "link_check.qos";

const className = (core: QosCore) => (core === "5gs" ? "5QI" : "QCI");

/** What the class is defined for (3GPP TS 23.203 table 6.1.7 and TS 23.501 table 5.7.4-1). */
function meaningKey(c: number): string {
  if (c >= 1 && c <= 9) return `c${c}`;
  if (c === 10) return "c10";
  if ((c >= 65 && c <= 67) || c === 69 || c === 70) return "emergency";
  if ((c >= 71 && c <= 74) || c === 76) return "uplink";
  if (c === 75 || c === 79 || (c >= 82 && c <= 86)) return "machines";
  if (c === 80) return "low_latency";
  if (c >= 87 && c <= 90) return "xr";
  if (c >= 128 && c <= 254) return "operator";
  return "unknown";
}

const isNonGbr = (c: number) => (c >= 5 && c <= 10) || c === 69 || c === 70 || c === 79 || c === 80;

/** Finer than the Speed settings card, so two close ceilings never print the same. */
function useRate() {
  const { t, i18n } = useTranslation("cellular");
  return (kbps: number) => {
    const [unit, div] = kbps >= 1_000_000 ? ["gbps", 1_000_000] : kbps >= 1000 ? ["mbps", 1000] : ["kbps", 1];
    return t(`link_check.units.${unit}`, {
      v: (kbps / Number(div)).toLocaleString(i18n.language, { maximumFractionDigits: 6 }),
    });
  };
}

function Fact({ label, value }: { label: string; value: string | null }) {
  const { t } = useTranslation("cellular");
  return (
    <div className={QOS.ROW}>
      <dt className={QOS.KEY}>{label}</dt>
      <dd className={cn(QOS.VALUE, value === null && "text-on-surface-variant")}>{value ?? t(`${K}.not_reported`)}</dd>
    </div>
  );
}

function Reading({ reading }: { reading: QosReading }) {
  const { t } = useTranslation("cellular");
  const rate = useRate();
  const c = reading.class;
  const { gbr_dl_kbps: gdl, gbr_ul_kbps: gul } = reading;
  const pair = (dl: number, ul: number) => t(`${K}.pair`, { down: rate(dl), up: rate(ul) });
  const guaranteed =
    c === null ? null : isNonGbr(c) ? t(`${K}.guaranteed_none`) : gdl !== null && gul !== null ? pair(gdl, gul) : null;

  return (
    <div className={QOS.COLUMN}>
      <div className={QOS.READOUT}>
        <span className={QOS.UNIT}>{className(reading.core)}</span>
        <span className={QOS.NUMERAL}>{c ?? "—"}</span>
      </div>
      <p className={QOS.TEXT}>
        {c === null ? t(reading.several ? `${K}.several` : `${K}.class_missing`) : t(`${K}.meaning.${meaningKey(c)}`)}
      </p>
      {reading.pending ? <p className={QOS.NOTE}>{t(`${K}.pending`)}</p> : null}
      <dl className={QOS.STACK}>
        <Fact label={t(`${K}.guaranteed`)} value={guaranteed} />
        <Fact
          label={t(`${K}.ceiling_dl`)}
          value={reading.ambr_dl_kbps === null ? null : rate(reading.ambr_dl_kbps)}
        />
        <Fact
          label={t(`${K}.ceiling_ul`)}
          value={reading.ambr_ul_kbps === null ? null : rate(reading.ambr_ul_kbps)}
        />
      </dl>
    </div>
  );
}

function ChangeRow({ change }: { change: QosChange }) {
  const { t, i18n } = useTranslation("cellular");
  const rate = useRate();
  const label = { class: "class", dl: "ceiling_dl", ul: "ceiling_ul" } as const;
  return (
    <li className={QOS.CHANGE}>
      <time className={QOS.CHANGE_TIME} dateTime={new Date(change.at * 1000).toISOString()}>
        {new Date(change.at * 1000).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" })}
      </time>
      {change.changed.map((field) => {
        const show = (v: number | null) =>
          v === null ? "—" : field === "class" ? `${className(change.core)} ${v}` : rate(v);
        return (
          <div key={field} className={QOS.CHANGE_LINE}>
            <span className={QOS.KEY}>{t(`${K}.${label[field]}`)}</span>
            <span className={QOS.VALUE}>
              {t(`${K}.from_to`, { from: show(change.from[field]), to: show(change.to[field]) })}
            </span>
          </div>
        );
      })}
      {change.apn_changed ? <p className={QOS.NOTE}>{t(`${K}.apn_changed`)}</p> : null}
    </li>
  );
}

function Changes({ reading }: { reading: QosReading }) {
  const { t, i18n } = useTranslation("cellular");
  return (
    <section className={QOS.COLUMN}>
      <h3 className={KEY_LABEL}>{t(`${K}.changes`)}</h3>
      {reading.changes.length > 0 ? (
        <ul className={QOS.STACK}>
          {reading.changes.map((c) => (
            <ChangeRow key={`${c.at}-${c.core}`} change={c} />
          ))}
        </ul>
      ) : (
        <p className={QOS.TEXT}>
          {reading.first_at === null
            ? t(`${K}.no_baseline`)
            : t(`${K}.no_changes`, {
                date: new Date(reading.first_at * 1000).toLocaleDateString(i18n.language, { dateStyle: "medium" }),
              })}
        </p>
      )}
      <p className={QOS.NOTE}>{t(`${K}.note`)}</p>
    </section>
  );
}

export function QosCard({ core }: { core: QosCore }) {
  const { t } = useTranslation("cellular");
  const { reading, error, retry } = useQos(core);
  return (
    <Card className={CARD_SHELL}>
      <CardHeader className={CARD_HEADER}>
        <CardTitle className={CARD_TITLE}>{t(`${K}.title`)}</CardTitle>
        <CardDescription className={CARD_DESCRIPTION}>{t(`${K}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className={CARD_CONTENT}>
        {reading ? (
          <div className={QOS.GRID}>
            <Reading reading={reading} />
            <Changes reading={reading} />
          </div>
        ) : error ? (
          <div className={QOS.ERROR} role="alert">
            <p className={QOS.TEXT}>{t(error === "modem_busy" ? `${K}.error_busy` : `${K}.error`)}</p>
            <Button variant="tonal-neutral" size="sm" onClick={retry}>
              {t("link_check.states.retry")}
            </Button>
          </div>
        ) : (
          <div className={QOS.GRID} aria-hidden>
            <div className={QOS.COLUMN}>
              <Skeleton className={SKELETON.NUMERAL} />
              <Skeleton className={SKELETON.LINE} />
              <div className={QOS.STACK}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className={SKELETON.SETTING_ROW} />
                ))}
              </div>
            </div>
            <div className={QOS.COLUMN}>
              <Skeleton className={SKELETON.LINE} />
              <Skeleton className={SKELETON.FOOT} />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
