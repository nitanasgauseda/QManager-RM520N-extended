"use client";

import * as React from "react";
import Image from "next/image";
import { CopyIcon, QrCodeIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

import { COMMUNITY, PILL_GLYPH, WALLET } from "./shapes";

const K = "donate.links";

/**
 * This edition's own wallets. Addresses, coins and networks are never
 * translated. Each `/donate/<id>.svg` encodes exactly the address beside it, so
 * the two change together: docs/reference/about-support.md says how.
 */
const WALLETS = [
  {
    id: "btc",
    coin: "BTC",
    network: "Bitcoin",
    address: "bc1qvnhkegkqf5qw5ud3udq3039wh9mt3a5nzekupz",
  },
  {
    id: "eth",
    coin: "ETH / USDT",
    network: "Ethereum (ERC-20)",
    address: "0xACCe8e425D9FaF499781432A801662bE971958f6",
  },
  {
    id: "tron",
    coin: "USDT",
    network: "Tron (TRC-20)",
    address: "TRr6ThimpaQ31gwNGXv8wLDb1nxDFrMRYa",
  },
] as const;

/** The third code opens below the fold of a short dialog; bring it into view. */
function revealOnMount(el: HTMLDivElement | null): void {
  el?.scrollIntoView({ block: "nearest" });
}

/**
 * The donation addresses, rendered identically by the `/support` band and by
 * the Donate dialog, so the two cannot drift.
 */
export function DonateLinks({
  className,
}: {
  className?: string;
}): React.JSX.Element {
  const { t } = useTranslation("common");
  const baseId = React.useId();
  const [openQr, setOpenQr] = React.useState<string | null>(null);

  const handleCopy = async (address: string, name: string) => {
    if (await copyText(address)) toast.success(t(`${K}.copied`, { name }));
    else toast.error(t(`${K}.copy_failed`));
  };

  return (
    <div
      className={cn(WALLET.LIST, className)}
      role="group"
      aria-label={t(`${K}.group_label`)}
    >
      {WALLETS.map((w) => {
        const name = `${w.coin}, ${w.network}`;
        const open = openQr === w.id;
        const qrId = `${baseId}-${w.id}`;
        return (
          <div key={w.id} className={WALLET.ROW}>
            <div className={WALLET.HEAD}>
              <span className={WALLET.COIN}>{w.coin}</span>
              <span className={WALLET.NETWORK}>{w.network}</span>
            </div>
            <p className={WALLET.ADDRESS}>{w.address}</p>
            <div className={WALLET.ACTIONS}>
              <Button
                type="button"
                variant="tonal"
                size="action"
                onClick={() => handleCopy(w.address, name)}
                aria-label={t(`${K}.copy_aria`, { name })}
              >
                <CopyIcon className={PILL_GLYPH} aria-hidden="true" />
                {t(`${K}.copy`)}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="action"
                onClick={() => setOpenQr(open ? null : w.id)}
                aria-expanded={open}
                aria-controls={open ? qrId : undefined}
                aria-label={t(`${K}.qr_alt`, { name })}
              >
                <QrCodeIcon className={PILL_GLYPH} aria-hidden="true" />
                QR
              </Button>
            </div>
            {open ? (
              <div
                ref={revealOnMount}
                id={qrId}
                className={cn(COMMUNITY.PLATE, WALLET.QR)}
              >
                <Image
                  src={`/donate/${w.id}.svg`}
                  alt={t(`${K}.qr_alt`, { name })}
                  width={192}
                  height={192}
                  className={COMMUNITY.IMAGE}
                />
              </div>
            ) : null}
          </div>
        );
      })}
      <p className={WALLET.NOTE}>{t(`${K}.network_note`)}</p>
    </div>
  );
}

export default DonateLinks;
