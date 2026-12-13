"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MaterialSymbol } from "@/components/ui/material-symbol";
import { SEGMENTED, SegmentedField } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import type { GnssInterferenceState } from "@/hooks/use-gnss";

import { BADGE_GLYPH_SIZE, FOOT_TOGGLE, HEAD, INTERFERENCE_BADGE, SKELETON } from "./shapes";

export const K = "gps";

export const renderCheckGlyph = (className: string) => (
  <MaterialSymbol name="check" filled size={SEGMENTED.GLYPH} aria-hidden="true" className={className} />
);

/** Coordinates are quantities: five decimals is about one metre. */
export const fmtCoord = (v: number) => v.toFixed(5);

export const fmtWhen = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleString(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export const fmtTime = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

export type Translate = (key: string, opts?: Record<string, unknown>) => string;

export function fmtDuration(s: number, t: Translate): string {
  if (s < 60) return t(`${K}.unit.seconds`, { n: Math.round(s) });
  if (s < 3600) return t(`${K}.unit.minutes`, { n: Math.round(s / 60) });
  if (s < 86_400) return t(`${K}.unit.hours`, { n: Math.round(s / 360) / 10 });
  return t(`${K}.unit.days`, { n: Math.round(s / 8640) / 10 });
}

export function CardHead({
  title,
  description,
  chip,
  pad,
  chipSkeleton = false,
}: {
  title: string;
  description: string;
  chip?: ReactNode;
  pad: string;
  chipSkeleton?: boolean;
}) {
  return (
    <CardHeader className={pad}>
      <div className={HEAD.ROW}>
        <div className={HEAD.TEXT}>
          <CardTitle className={HEAD.TITLE}>{title}</CardTitle>
          <CardDescription className={HEAD.DESCRIPTION}>{description}</CardDescription>
        </div>
        {chipSkeleton ? <Skeleton className={SKELETON.CHIP} /> : chip}
      </div>
    </CardHeader>
  );
}

export function InterferenceBadge({ state }: { state: GnssInterferenceState }) {
  const { t } = useTranslation("cellular");
  const b = INTERFERENCE_BADGE[state];
  return (
    <Badge variant={b.variant} className="flex-none">
      <MaterialSymbol name={b.glyph} size={BADGE_GLYPH_SIZE} />
      {t(`${K}.interference.state.${state}`)}
    </Badge>
  );
}

/** An Off/On draft toggle for a CardFoot's left slot. */
export function FootToggle({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation("cellular");
  return (
    <div className={FOOT_TOGGLE.ROOT}>
      <span className={FOOT_TOGGLE.LABEL}>{label}</span>
      <SegmentedField
        value={value ? "on" : "off"}
        onValueChange={(v) => onChange(v === "on")}
        options={[
          { value: "off", label: t(`${K}.off`) },
          { value: "on", label: t(`${K}.on`) },
        ]}
        ariaLabel={label}
        breakpoint="never"
        disabled={disabled}
        glyph={renderCheckGlyph}
      />
    </div>
  );
}
