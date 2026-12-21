"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import { useSafeChange } from "@/hooks/use-safe-change";
import { GROUP_LABEL, ROW, ROW_GROUP } from "./shapes";

const K = "safe_change.setting";

/** Turns the "keep this change?" protection on or off; saves at once. */
export function SafeChangeRow() {
  const { t } = useTranslation("common");
  const { state, act } = useSafeChange();
  const [busy, setBusy] = useState(false);

  const change = async (enabled: boolean) => {
    setBusy(true);
    const r = await act({ action: "set_enabled", enabled });
    setBusy(false);
    if (r.ok) toast.success(t(enabled ? `${K}.on` : `${K}.off`));
    else toast.error(t(`${K}.failed`));
  };

  return (
    <>
      <span className={GROUP_LABEL}>{t(`${K}.section`)}</span>
      <div className={ROW_GROUP}>
        <div className={ROW.ROOT}>
          <div className={ROW.TEXT}>
            <span id="safe-change-label" className={ROW.LABEL}>
              {t(`${K}.label`)}
            </span>
            <span className={ROW.CONSEQUENCE}>{t(`${K}.hint`)}</span>
          </div>
          <div className={ROW.CONTROL}>
            <Switch
              aria-labelledby="safe-change-label"
              checked={state?.enabled ?? false}
              disabled={!state || busy}
              onCheckedChange={change}
            />
          </div>
        </div>
      </div>
    </>
  );
}
