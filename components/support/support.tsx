"use client";

import type * as React from "react";
import { BugIcon, ExternalLinkIcon, FileTextIcon, HeartIcon } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { APP_VERSION } from "@/lib/i18n/app-version";
import { staggerContainer, staggerItem, staggerRowItem, staggerRows } from "@/lib/motion";
import { cn } from "@/lib/utils";

import DonateLinks from "./donate-links";
import {
  ACTION_LIST,
  ACTION_ROW,
  BAND,
  CARD_DESC,
  CARD_PAD,
  CARD_SHELL,
  CARD_TITLE,
  FOCUS_RING,
  PAGE_HEAD,
  PAGE_ROOT,
} from "./shapes";

const K = "support";
const D = "donate";

// Addresses, not copy — none of these is translated. The repo slug mirrors
// system/update.sh's own GITHUB_REPO, which is the build this device ships from.
const GITHUB_REPO = "nitanasgauseda/QManager-RM520N-extended";

const LINKS = {
  ISSUES: `https://github.com/${GITHUB_REPO}/issues`,
  ISSUES_LABEL: `github.com/${GITHUB_REPO}/issues`,
  RELEASES: `https://github.com/${GITHUB_REPO}/releases`,
} as const;

interface ActionRowProps {
  href: string;
  icon: React.ReactNode;
  label: string;
  /** The destination, shown under the label so the row says where it goes. */
  dest: string;
  /** True when the destination is an address the machine emits verbatim. */
  mono?: boolean;
  newTabLabel: string;
}

/** One 64px row where the whole row is the link, not the address text inside it. */
function ActionRow({
  href,
  icon,
  label,
  dest,
  mono = false,
  newTabLabel,
}: ActionRowProps): React.JSX.Element {
  return (
    <motion.a
      variants={staggerRowItem}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(ACTION_ROW.ROOT, FOCUS_RING)}
    >
      <span className={ACTION_ROW.DISC} aria-hidden="true">
        {icon}
      </span>
      <span className={ACTION_ROW.TEXT}>
        <span className={ACTION_ROW.LABEL}>{label}</span>
        <span
          className={mono ? ACTION_ROW.DEST_MONO : ACTION_ROW.DEST}
          title={dest}
        >
          {dest}
        </span>
      </span>
      <ExternalLinkIcon className={ACTION_ROW.EXT} aria-hidden="true" />
      <span className="sr-only">{newTabLabel}</span>
    </motion.a>
  );
}

/**
 * `/support` — where to get help, and one place to give back. Static, so the
 * page has no loading, empty or error state.
 */
export function SupportComponent(): React.JSX.Element {
  const { t } = useTranslation("common");
  const newTab = t(`${K}.opens_new_tab`);

  return (
    <motion.div
      className={PAGE_ROOT}
      initial="hidden"
      animate="visible"
      variants={staggerContainer}
    >
      <motion.header variants={staggerItem} className={PAGE_HEAD.ROOT}>
        <div className={PAGE_HEAD.TITLES}>
          <h1 className={PAGE_HEAD.TITLE}>{t(`${K}.page.title`)}</h1>
          <p className={PAGE_HEAD.DESC}>{t(`${K}.page.description`)}</p>
        </div>
      </motion.header>

      <motion.div variants={staggerItem}>
        <Card className={CARD_SHELL}>
          <CardHeader className={CARD_PAD}>
            <CardTitle className={CARD_TITLE}>
              {t(`${K}.help.title`)}
            </CardTitle>
            <CardDescription className={CARD_DESC}>
              {t(`${K}.help.description`)}
            </CardDescription>
          </CardHeader>
          <CardContent className={CARD_PAD}>
            <motion.div variants={staggerRows} className={ACTION_LIST}>
              <ActionRow
                href={LINKS.ISSUES}
                icon={<BugIcon className={ACTION_ROW.GLYPH} />}
                label={t(`${K}.help.bug.label`)}
                dest={LINKS.ISSUES_LABEL}
                mono
                newTabLabel={newTab}
              />
              <ActionRow
                href={LINKS.RELEASES}
                icon={<FileTextIcon className={ACTION_ROW.GLYPH} />}
                label={t(`${K}.help.release_notes.label`)}
                dest={t(`${K}.help.release_notes.dest`, {
                  version: APP_VERSION,
                })}
                newTabLabel={newTab}
              />
            </motion.div>
          </CardContent>
        </Card>
      </motion.div>

      <motion.section variants={staggerItem} className={BAND.ROOT}>
        <div className={BAND.INNER}>
          <div className={BAND.DISC} aria-hidden="true">
            <HeartIcon className={cn(BAND.DISC_GLYPH, "fill-current")} />
          </div>
          <div className={BAND.TEXT}>
            <h3 className={BAND.TITLE}>{t(`${D}.band.title`)}</h3>
            <p className={BAND.BODY}>{t(`${D}.band.body`)}</p>
            <DonateLinks className="pt-0.5" />
          </div>
        </div>
      </motion.section>
    </motion.div>
  );
}

export default SupportComponent;
