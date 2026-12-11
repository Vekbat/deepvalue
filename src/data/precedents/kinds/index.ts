// The precedent deals of each kind other than operating, each kind's in its own file (owned by its precedents builder).

import type { SectorKind } from "@/data/sector";
import bank from "./bank.json";
import insurer from "./insurer.json";
import parts from "./parts.json";
import reit from "./reit.json";
import type { KindDeal } from "./types";

export type { KindDeal, KindDealQuote } from "./types";

export const KIND_DEALS: Record<SectorKind, KindDeal[]> = {
  bank: bank as KindDeal[],
  insurer: insurer as KindDeal[],
  reit: reit as KindDeal[],
  parts: parts as KindDeal[],
};

export const kindDeals = (kind: SectorKind): KindDeal[] => KIND_DEALS[kind];
