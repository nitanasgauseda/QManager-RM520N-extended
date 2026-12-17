"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { Skeleton } from "@/components/ui/skeleton";
import { useOperatorView, type OperatorView } from "@/hooks/use-operator-view";
import { cn } from "@/lib/utils";

import { CardHead, K, type Translate } from "./parts";
import { ACTION_GLYPH_SIZE, BADGE_GLYPH_SIZE, BODY, CARD_PAD, NOTE, OPERATOR, PEER_CARD, RECEIPT, SKELETON } from "./shapes";

const OperatorMap = dynamic(() => import("./operator-map"), {
  ssr: false,
  loading: () => <Skeleton className={OPERATOR.MAP} />,
});

const O = `${K}.operator`;
const KNOWN_ERRORS = new Set(["no_status", "no_serving_cell"]);
/** Receipt rows in the loaded view; the skeleton draws the same count. */
const ROWS = 6;

function fmtDist(m: number, t: Translate, locale: string): string {
  if (m < 1000) return t(`${O}.m`, { n: Math.round(m).toLocaleString(locale) });
  return t(`${O}.km`, { n: (m / 1000).toLocaleString(locale, { maximumFractionDigits: m < 10_000 ? 1 : 0 }) });
}

function Receipt({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={RECEIPT.ROW}>
      <span className={RECEIPT.KEY}>{label}</span>
      <span className={RECEIPT.VALUE}>{children}</span>
    </div>
  );
}

const Quiet = ({ children }: { children: React.ReactNode }) => (
  <span className="text-on-surface-variant ml-1 font-medium">{children}</span>
);

function Loaded({ v }: { v: OperatorView }) {
  const { t, i18n } = useTranslation("cellular");
  const locale = i18n.language;
  const sv = v.serving;
  const located = v.neighbours.filter((n) => n.tower).length;
  const hasMap = !!(sv.tower || v.truth || located > 0);

  return (
    <div className={OPERATOR.SPLIT}>
      <div className="flex min-w-0 flex-col gap-2">
        {hasMap ? (
          <>
            <OperatorMap view={v} ariaLabel={t(`${O}.map_label`)} />
            <div className={OPERATOR.LEGEND}>
              <span className={OPERATOR.LEGEND_ITEM}>
                <span className={cn(OPERATOR.LEGEND_DOT, "bg-primary")} aria-hidden="true" />
                {t(`${O}.legend.serving`)}
              </span>
              {sv.ring_m ? (
                <span className={OPERATOR.LEGEND_ITEM}>
                  <span className={OPERATOR.LEGEND_RING} aria-hidden="true" />
                  {t(`${O}.legend.ring`)}
                </span>
              ) : null}
              {located > 0 ? (
                <span className={OPERATOR.LEGEND_ITEM}>
                  <span className={cn(OPERATOR.LEGEND_DOT, "bg-surface-container-high ring-1 ring-inset ring-tag-neutral-border")} aria-hidden="true" />
                  {t(`${O}.legend.neighbour`)}
                </span>
              ) : null}
              {v.estimate ? (
                <span className={OPERATOR.LEGEND_ITEM}>
                  <span className={OPERATOR.LEGEND_AREA} aria-hidden="true" />
                  {t(`${O}.legend.estimate`)}
                </span>
              ) : null}
              {v.truth ? (
                <span className={OPERATOR.LEGEND_ITEM}>
                  <span className={cn(OPERATOR.LEGEND_DOT, "bg-warning")} aria-hidden="true" />
                  {t(v.truth.source === "gps" ? `${O}.legend.truth_gps` : `${O}.legend.truth_home`)}
                </span>
              ) : null}
            </div>
          </>
        ) : (
          <div className={OPERATOR.EMPTY}>
            <span className={OPERATOR.EMPTY_TITLE}>{t(`${O}.no_tower_title`)}</span>
            <span className={NOTE}>{t(`${O}.no_tower_hint`)}</span>
            <Button asChild variant="tonal-neutral" size="action">
              <Link href="/cellular/tower-map/">
                {t(`${K}.location.tower_map`)}
                <MaterialSymbol name="chevron_right" size={ACTION_GLYPH_SIZE} />
              </Link>
            </Button>
          </div>
        )}
      </div>

      <div className={RECEIPT.STACK}>
        <Receipt label={t(`${O}.serving_cell`)}>{sv.cell ?? <Quiet>—</Quiet>}</Receipt>
        <Receipt label={t(`${O}.channel`)}>
          {sv.pci !== null ? <span>{t(`${O}.pci`, { n: sv.pci })}</span> : null}
          {sv.earfcn !== null ? <span className="ml-2">{t(`${O}.earfcn`, { n: sv.earfcn })}</span> : null}
          {sv.pci === null && sv.earfcn === null ? <Quiet>—</Quiet> : null}
        </Receipt>
        <Receipt label={t(`${O}.ta`)}>
          {sv.ta !== null && sv.ring_m ? (
            <>
              <span>{sv.ta}</span>
              <Quiet>
                {t(`${O}.ring`, { min: fmtDist(sv.ring_m.min, t, locale), max: fmtDist(sv.ring_m.max, t, locale) })}
              </Quiet>
            </>
          ) : (
            <Quiet>{t(`${O}.no_ta`)}</Quiet>
          )}
        </Receipt>
        <Receipt label={t(`${O}.neighbours`)}>
          {v.neighbours.length > 0 ? (
            t(`${O}.located`, { n: located, total: v.neighbours.length })
          ) : (
            <Quiet>{t(`${O}.none_measured`)}</Quiet>
          )}
        </Receipt>
        <Receipt label={t(`${O}.estimate`)}>
          {v.estimate ? (
            <>
              <span>{t(`${O}.within`, { d: fmtDist(v.estimate.radius_m, t, locale) })}</span>
              <Quiet>{t(`${O}.method.${v.estimate.method}`)}</Quiet>
            </>
          ) : (
            <Quiet>{t(`${O}.no_estimate`)}</Quiet>
          )}
        </Receipt>
        <Receipt label={t(`${O}.error`)}>
          {v.error_m !== null && v.truth ? (
            <>
              <span>{fmtDist(v.error_m, t, locale)}</span>
              <Quiet>{t(v.truth.source === "gps" ? `${O}.vs_gps` : `${O}.vs_home`)}</Quiet>
            </>
          ) : (
            <Quiet>{t(`${O}.no_truth`)}</Quiet>
          )}
        </Receipt>
        <p className={cn(NOTE, "px-1 pt-1")}>{t(`${O}.note`)}</p>
      </div>
    </div>
  );
}

export function OperatorCard() {
  const { t } = useTranslation("cellular");
  const api = useOperatorView();
  const v = api.state;
  const loading = api.isLoading;

  const refresh = (
    <Button type="button" variant="tonal-neutral" size="action" disabled={loading} onClick={() => void api.refresh()}>
      <MaterialSymbol
        name={loading ? "progress_activity" : "refresh"}
        size={ACTION_GLYPH_SIZE}
        className={loading ? "motion-safe:animate-spin" : undefined}
      />
      {v ? t(`${O}.refresh`) : t(`${O}.check`)}
    </Button>
  );
  const errorText = api.error && KNOWN_ERRORS.has(api.error) ? t(`${O}.errors.${api.error}`) : t(`${O}.errors.failed`);

  let body: React.ReactNode;
  if (v) {
    body = <Loaded v={v} />;
  } else if (loading) {
    body = (
      <div className={OPERATOR.SPLIT} aria-busy="true">
        <Skeleton className={OPERATOR.MAP} />
        <div className={RECEIPT.STACK}>
          {Array.from({ length: ROWS }).map((_, i) => (
            <div key={i} className={RECEIPT.ROW}>
              <Skeleton className={SKELETON.LABEL} />
              <Skeleton className={SKELETON.VALUE} />
            </div>
          ))}
        </div>
      </div>
    );
  } else if (api.error) {
    body = (
      <div className={OPERATOR.EMPTY}>
        <Badge variant="destructive">
          <MaterialSymbol name="error" size={BADGE_GLYPH_SIZE} />
          {errorText}
        </Badge>
        <Button type="button" variant="tonal-neutral" size="action" onClick={() => void api.refresh()}>
          <MaterialSymbol name="refresh" size={ACTION_GLYPH_SIZE} />
          {t(`${K}.retry`)}
        </Button>
      </div>
    );
  } else {
    body = (
      <div className={OPERATOR.EMPTY}>
        <span className={OPERATOR.EMPTY_TITLE}>{t(`${O}.idle_title`)}</span>
        <span className={NOTE}>{t(`${O}.idle_hint`)}</span>
      </div>
    );
  }

  return (
    <Card className={PEER_CARD}>
      <CardHead
        title={t(`${O}.title`)}
        description={t(`${O}.description`)}
        pad={CARD_PAD}
        chip={
          <div className="flex flex-none flex-wrap items-center gap-2">
            {v && api.error ? (
              <Badge variant="warning">
                <MaterialSymbol name="warning" size={BADGE_GLYPH_SIZE} />
                {t(`${O}.refresh_failed`)}
              </Badge>
            ) : null}
            {refresh}
          </div>
        }
      />
      <CardContent className={cn(CARD_PAD, BODY)}>{body}</CardContent>
    </Card>
  );
}
