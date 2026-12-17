"use client";

import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { staggerContainer, staggerItem } from "@/lib/motion";

import { PAGE_HEAD, PAGE_ROOT } from "../shapes";
import { ChaffCard } from "./chaff-card";
import { DuressCard } from "./duress-card";
import { IpRotateCard } from "./ip-rotate-card";
import { K } from "./parts";
import { CELL, STACK } from "./shapes";

export default function Privacy() {
  const { t } = useTranslation("system-settings");
  return (
    <motion.div className={PAGE_ROOT} variants={staggerContainer} initial="hidden" animate="visible">
      <motion.div variants={staggerItem}>
        <div className={PAGE_HEAD.ROOT}>
          <div className={PAGE_HEAD.TITLES}>
            <h1 className={PAGE_HEAD.TITLE}>{t(`${K}.page.title`)}</h1>
            <p className={PAGE_HEAD.DESC}>{t(`${K}.page.description`)}</p>
          </div>
        </div>
      </motion.div>
      <motion.div className={STACK} variants={staggerContainer}>
        <motion.div variants={staggerItem} className={CELL}>
          <IpRotateCard />
        </motion.div>
        <motion.div variants={staggerItem} className={CELL}>
          <ChaffCard />
        </motion.div>
        <motion.div variants={staggerItem} className={CELL}>
          <DuressCard />
        </motion.div>
      </motion.div>
    </motion.div>
  );
}
