"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CardFoot } from "@/components/ui/card-foot";
import { SaveButton, useSaveFlash } from "@/components/ui/save-button";
import { cn } from "@/lib/utils";
import { BYPASS_PRESETS, type BypassPreset } from "@/types/traffic-engine";

import { CARD_BODY, CARD_DESC, CARD_HEAD, CARD_PAD, CARD_SHELL, CARD_TITLE, PRESET } from "./shapes";

interface PresetCardProps {
  saved: BypassPreset;
  /** The engine runs, so applying restarts it. */
  engineOn: boolean;
  disabled: boolean;
  isSaving: boolean;
  /** Saves and toasts; true on success. */
  onSave: (preset: BypassPreset) => Promise<boolean>;
}

/** Which bypass recipe both modes use. A draft until Apply (Card-Foot Apply Rule). */
export function PresetCard({ saved, engineOn, disabled, isSaving, onSave }: PresetCardProps) {
  const { t } = useTranslation("local-network");
  const [draft, setDraft] = useState<BypassPreset | null>(null);
  const { saved: flash, markSaved } = useSaveFlash();
  // A preset saved elsewhere (the site test) replaces an equal draft on its own.
  const shown = draft ?? saved;
  const dirty = shown !== saved;

  const apply = async () => {
    if (await onSave(shown)) {
      setDraft(null);
      markSaved();
    }
  };

  const status = dirty
    ? t(engineOn ? "traffic_engine.preset_foot_restart" : "traffic_engine.preset_foot_later")
    : undefined;

  return (
    <Card id="traffic-engine-preset" className={CARD_SHELL}>
      <CardHeader className={cn(CARD_PAD, CARD_HEAD)}>
        <CardTitle className={CARD_TITLE}>{t("traffic_engine.preset_title")}</CardTitle>
        <CardDescription className={CARD_DESC}>{t("traffic_engine.preset_desc")}</CardDescription>
      </CardHeader>
      <CardContent className={cn(CARD_PAD, CARD_BODY)}>
        <div role="radiogroup" aria-label={t("traffic_engine.preset_title")} className={PRESET.LIST}>
          {BYPASS_PRESETS.map((id) => {
            const on = id === shown;
            return (
              <label key={id} className={cn(PRESET.ROW, on && PRESET.ROW_ON)}>
                <input
                  type="radio"
                  name="bypass-preset"
                  value={id}
                  checked={on}
                  disabled={disabled || isSaving}
                  onChange={() => setDraft(id)}
                  className="sr-only"
                />
                <span className={PRESET.TEXT}>
                  <span className={PRESET.NAME}>{t(`traffic_engine.preset_${id}`)}</span>
                  <span className={cn(PRESET.DESC, !on && PRESET.DESC_REST)}>
                    {t(`traffic_engine.preset_${id}_desc`)}
                  </span>
                </span>
                <CheckIcon className={cn(PRESET.CHECK, !on && "invisible")} aria-hidden="true" />
              </label>
            );
          })}
        </div>
        <CardFoot
          status={status}
          actions={
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDraft(null)}
                disabled={!dirty || isSaving}
              >
                {t("traffic_engine.discard")}
              </Button>
              <SaveButton
                type="button"
                isSaving={isSaving}
                saved={flash}
                disabled={!dirty || disabled}
                onClick={() => void apply()}
                label={t("actions.apply", { ns: "common" })}
                savingLabel={t("traffic_engine.applying")}
              />
            </>
          }
        />
      </CardContent>
    </Card>
  );
}
