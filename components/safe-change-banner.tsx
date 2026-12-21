"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ShieldCheckIcon } from "lucide-react";

import { Banner, bannerActionVariants } from "@/components/ui/banner";
import { useSafeChange, type SafeChangeKind, type SafeChangeState } from "@/hooks/use-safe-change";

// Shell banner: confirm a risky change before the modem undoes it, and say so when it did.

const K = "safe_change";

function useCountdown(state: SafeChangeState | null): number {
  const [now, setNow] = useState(0);
  const [base, setBase] = useState<{ state: SafeChangeState | null; at: number }>({ state: null, at: 0 });
  const ticking = state?.pending === true && !state.reverting;
  useEffect(() => {
    const start = setTimeout(() => {
      const at = Date.now();
      setBase({ state, at });
      setNow(at);
    }, 0);
    if (!ticking) return () => clearTimeout(start);
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(start);
      clearInterval(id);
    };
  }, [state, ticking]);
  if (!state) return 0;
  const elapsed = base.state === state ? Math.floor((now - base.at) / 1000) : 0;
  return Math.max(0, state.remaining - elapsed);
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function SafeChangeBanner() {
  const { t } = useTranslation("common");
  const { state, act } = useSafeChange();
  const [busy, setBusy] = useState(false);
  const left = useCountdown(state);

  if (!state) return null;
  const names = (kinds: SafeChangeKind[]) =>
    [...new Set(kinds.map((k) => t(`${K}.kind.${k}`, { defaultValue: k })))].join(", ");

  const run = async (action: "confirm" | "revert" | "dismiss") => {
    setBusy(true);
    const r = await act({ action });
    setBusy(false);
    if (r.ok) {
      if (action === "confirm") toast.success(t(`${K}.toast.kept`));
      return;
    }
    toast.error(t(r.error === "already_reverting" ? `${K}.toast.too_late` : `${K}.toast.failed`));
  };

  if (state.pending) {
    const working = state.reverting || left === 0;
    return (
      <div className="mx-2 mb-2 lg:mx-6">
        <Banner
          role={working ? "in-progress" : "degraded"}
          icon={working ? undefined : ShieldCheckIcon}
          title={working ? t(`${K}.reverting_title`) : t(`${K}.title`, { time: clock(left) })}
          description={
            working
              ? t(`${K}.reverting_body`, { what: names(state.kinds) })
              : t(state.kinds.includes("ippt") ? `${K}.body_ippt` : `${K}.body`, { what: names(state.kinds) })
          }
          action={
            working ? undefined : (
              <>
                <button
                  type="button"
                  className={bannerActionVariants({ tone: "on-warning" })}
                  onClick={() => run("revert")}
                  disabled={busy}
                >
                  {t(`${K}.revert`)}
                </button>
                <button
                  type="button"
                  className={bannerActionVariants({ tone: "warning" })}
                  onClick={() => run("confirm")}
                  disabled={busy}
                >
                  {t(`${K}.keep`)}
                </button>
              </>
            )
          }
        />
      </div>
    );
  }

  if (state.last && state.last.result !== "superseded") {
    const failed = state.last.result === "failed";
    return (
      <div className="mx-2 mb-2 lg:mx-6">
        <Banner
          role={failed ? "degraded" : "override"}
          title={t(failed ? `${K}.failed_title` : `${K}.reverted_title`)}
          description={t(failed ? `${K}.failed_body` : `${K}.reverted_body`, {
            what: names(failed ? state.last.failed : state.last.restored),
          })}
          action={
            <button
              type="button"
              className={bannerActionVariants({ tone: failed ? "warning" : "tonal" })}
              onClick={() => run("dismiss")}
              disabled={busy}
            >
              {t(`${K}.ok`)}
            </button>
          }
        />
      </div>
    );
  }
  return null;
}
