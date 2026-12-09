"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { CoverageState } from "@/data/universe";

/** A saved company's coverage, as the company bar states it: its state and, on a different lens, why. */
export interface CompanyCoverage {
  state: CoverageState;
  /** For a company valued on a different lens: the reason in full, and the few words the bar shows. */
  lens?: { reason: string; note: string } | null;
}

const CoverageContext = createContext<CompanyCoverage | null>(null);

/** Gives the company bar the company's coverage, read on the server from the universe index. */
export function CoverageProvider({ coverage, children }: { coverage: CompanyCoverage | null; children: ReactNode }) {
  return <CoverageContext.Provider value={coverage}>{children}</CoverageContext.Provider>;
}

/** The coverage of the company in view; null for one read from an uploaded report or live data. */
export const useCoverage = (): CompanyCoverage | null => useContext(CoverageContext);
