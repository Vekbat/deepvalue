/** Companies with saved data, so the app works with no keys and no network. */
export const DEMO_TICKERS = [
  "AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "NFLX", "CRM", "COST", "WMT",
  "HD", "MCD", "NKE", "SBUX", "PG", "KO", "PEP", "JNJ", "UNH", "HCA",
  "CAT", "LMT", "ITW", "UNP", "DIS",
] as const;

export type DemoTicker = (typeof DEMO_TICKERS)[number];
