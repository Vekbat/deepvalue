// =============================================================================
// DATA SOURCE SELECTION
// Chooses the provider for each kind of data from configuration alone. With
// nothing configured the app runs entirely on saved data.
//
//   SEC_CONTACT_EMAIL set   statements for any US-listed company, live from the SEC
//   FMP_API_KEY set         live prices
//   neither                 the saved demo companies, with the prices saved with them
//   DATA_MODE=demo          saved data only, whatever else is set
// =============================================================================

import { DemoProvider } from "./providers/demo";
import { EdgarClient } from "./providers/edgar/client";
import { EdgarProvider } from "./providers/edgar/provider";
import { FmpMarketDataProvider } from "./providers/fmp";
import type { FinancialsProvider, MarketDataProvider } from "./providers/types";

export interface DataSources {
  financials: FinancialsProvider;
  market: MarketDataProvider;
  /** True when statements come from saved snapshots. */
  demoFinancials: boolean;
  /** True when prices come from saved snapshots. */
  demoPrices: boolean;
}

type Environment = Record<string, string | undefined>;

const configured = (value: string | undefined): value is string => Boolean(value && value.trim());

export function resolveDataSources(env: Environment = process.env): DataSources {
  const demo = new DemoProvider();
  const forceDemo = env.DATA_MODE?.trim().toLowerCase() === "demo";
  const liveFinancials = !forceDemo && configured(env.SEC_CONTACT_EMAIL);
  const livePrices = !forceDemo && configured(env.FMP_API_KEY);

  return {
    financials: liveFinancials
      ? new EdgarProvider(new EdgarClient({ contactEmail: env.SEC_CONTACT_EMAIL!, cacheDir: env.EDGAR_CACHE_DIR }))
      : demo,
    market: livePrices ? new FmpMarketDataProvider(env.FMP_API_KEY!) : demo,
    demoFinancials: !liveFinancials,
    demoPrices: !livePrices,
  };
}
