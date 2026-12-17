"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircleIcon, CheckIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CARD_FOOT, CARD_FOOT_ACTIONS } from "@/components/ui/card-foot";
import { SEGMENTED, SegmentedField, type SegmentedBreakpointStep } from "@/components/ui/segmented-field";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { CARD_DESC, CARD_PAD, CARD_SHELL, CARD_TITLE } from "../shapes";
import { BODY, COL, ROW, ROW_LABEL, SKELETON, SPLIT } from "./shapes";

export const K = "privacy";
export type CardKey = "ip_rotate" | "chaff" | "duress";

export const glyph = (className: string) => <CheckIcon size={SEGMENTED.GLYPH} className={className} aria-hidden="true" />;

export const fmtWhen = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

export function CardHead({ card }: { card: CardKey }) {
  const { t } = useTranslation("system-settings");
  return (
    <CardHeader className={CARD_PAD}>
      <CardTitle className={CARD_TITLE}>{t(`${K}.${card}.title`)}</CardTitle>
      <CardDescription className={CARD_DESC}>{t(`${K}.${card}.description`)}</CardDescription>
    </CardHeader>
  );
}

export function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={ROW}>
      <span className={ROW_LABEL}>{label}</span>
      {children}
    </div>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  breakpoint = "never",
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  breakpoint?: SegmentedBreakpointStep;
}) {
  return (
    <SegmentedField
      value={value}
      onValueChange={onChange}
      options={options}
      ariaLabel={label}
      breakpoint={breakpoint}
      disabled={disabled}
      glyph={glyph}
    />
  );
}

export function OnOff({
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
  const { t } = useTranslation("system-settings");
  return (
    <Choice
      label={label}
      value={value ? "on" : "off"}
      options={[
        { value: "off", label: t(`${K}.off`) },
        { value: "on", label: t(`${K}.on`) },
      ]}
      onChange={(v) => onChange(v === "on")}
      disabled={disabled}
    />
  );
}

/** The load-failed card: title stays, verdict chip and Retry below it. */
export function CardError({ card, onRetry }: { card: CardKey; onRetry: () => void }) {
  const { t } = useTranslation("system-settings");
  return (
    <Card className={CARD_SHELL}>
      <CardHead card={card} />
      <CardContent className={cn(CARD_PAD, "flex flex-col items-start gap-3")}>
        <Badge variant="destructive">
          <AlertCircleIcon className="size-3" aria-hidden />
          {t(`${K}.load_failed`)}
        </Badge>
        <Button type="button" variant="tonal-neutral" size="action" onClick={onRetry}>
          {t(`${K}.retry`)}
        </Button>
      </CardContent>
    </Card>
  );
}

/** Skeleton in the loaded split: `rows` control rows and `left` under them, `children` in the right column. */
export function CardSkeleton({
  card,
  rows,
  left,
  children,
}: {
  card: CardKey;
  rows: number;
  left?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card className={CARD_SHELL} aria-busy="true">
      <CardHead card={card} />
      <CardContent className={cn(CARD_PAD, BODY)}>
        <div className={SPLIT}>
          <div className={COL}>
            {Array.from({ length: rows }).map((_, i) => (
              <div key={i} className={ROW}>
                <Skeleton className={SKELETON.LABEL} />
                <Skeleton className={SKELETON.CONTROL} />
              </div>
            ))}
            {left}
          </div>
          <div className={COL}>{children}</div>
        </div>
      </CardContent>
      <div className={cn(CARD_PAD, CARD_FOOT)} aria-hidden="true">
        <div className={CARD_FOOT_ACTIONS}>
          <Skeleton className={SKELETON.ACTION} />
        </div>
      </div>
    </Card>
  );
}
