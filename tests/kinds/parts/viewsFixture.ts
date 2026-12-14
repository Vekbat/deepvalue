// The five parts companies as their pages open: each saved snapshot and price, loaded as the server loads it (its
// starting peers' saved figures and the benchmark peers' saved multiples), evaluated on the spec's defaults. For the
// views' tests (tables, workbook and render), which read real saved data. The loader is server-only: the test file
// that imports this mocks "server-only".

import { historicalContext, historicalQuote } from "../../helpers/specialist";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "@/data/providers/demo";
import { assembleKindWorkspace } from "@/workspace/kinds/load";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { partsSpec, type PartsResults, type PartsSettings } from "@/workspace/kinds/parts";
import type { KindDefaults } from "@/workspace/kinds/types";

export const PARTS_TICKERS = ["BX", "KKR", "APO", "ARES", "BRK-B"];

export const SOURCES = { financials: "Saved SEC filings", prices: "Saved prices", demoFinancials: true, demoPrices: true };

export interface PartsCase {
  ticker: string;
  snapshot: CompanySnapshot;
  data: KindWorkspaceData;
  defaults: KindDefaults<PartsSettings>;
  results: PartsResults;
}

export async function partsCase(ticker: string): Promise<PartsCase> {
  const path = fileURLToPath(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url));
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as CompanySnapshot;
  const data = await assembleKindWorkspace("parts", snapshot.financials, snapshot.quote, SOURCES);
  const defaults = data.defaults as KindDefaults<PartsSettings>;
  const results = partsSpec.evaluate(snapshot.financials, snapshot.quote, defaults.settings, data.context);
  return { ticker, snapshot, data, defaults, results };
}

/** The same company re-valued on changed settings. */
export const revalue = (c: PartsCase, settings: PartsSettings): PartsResults => partsSpec.evaluate(c.snapshot.financials, c.snapshot.quote, settings, c.data.context);

/** Re-evaluate the Dec 8 peer and price assertions on the inputs they describe. */
export function decemberCase(c: PartsCase): PartsCase {
  const snapshot = { ...c.snapshot, quote: historicalQuote(c.snapshot.quote!) };
  const context = historicalContext(c.data.context);
  const defaults = partsSpec.defaults(snapshot.financials, snapshot.quote, context);
  const results = partsSpec.evaluate(snapshot.financials, snapshot.quote, defaults.settings, context);
  return { ...c, snapshot, data: { ...c.data, context, quote: snapshot.quote, defaults }, defaults, results };
}
