import type { CompanyFinancials } from "@/data/model";
// Consolidated statements of cash flows, USD millions. PLD reports USD thousands.
// Only continuing-operations rows need the three discontinued cash flows.
export const reconciliations: {
  ticker: string;
  date: string;
  accession: string;
  url: string;
  exchange: number;
  discontinued?: number[];
}[] = [
  {
    ticker: "MSFT",
    date: "2026-06-30",
    accession: "0001193125-26-323660",
    url: "https://www.sec.gov/Archives/edgar/data/789019/000119312526323660/msft-20260630.htm",
    exchange: -196,
  },
  {
    ticker: "AMZN",
    date: "2025-12-31",
    accession: "0001018724-26-000004",
    url: "https://www.sec.gov/Archives/edgar/data/1018724/000101872426000004/amzn-20251231.htm",
    exchange: 1164,
  },
  {
    ticker: "GOOGL",
    date: "2025-12-31",
    accession: "0001652044-26-000018",
    url: "https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm",
    exchange: 208,
  },
  {
    ticker: "APD",
    date: "2026-09-30",
    accession: "0000002969-26-000050",
    url: "https://www.sec.gov/Archives/edgar/data/2969/000000296926000050/apd-20260930.htm",
    exchange: 7.2,
  },
  {
    ticker: "LIN",
    date: "2025-12-31",
    accession: "0001628280-26-011430",
    url: "https://www.sec.gov/Archives/edgar/data/1707925/000162828026011430/lin-20251231.htm",
    exchange: 131,
  },
  {
    ticker: "PPG",
    date: "2025-12-31",
    accession: "0000079879-26-000046",
    url: "https://www.sec.gov/Archives/edgar/data/79879/000007987926000046/ppg-20251231.htm",
    exchange: 197,
    discontinued: [5, 0, 0],
  },
  {
    ticker: "Q",
    date: "2025-12-31",
    accession: "0002058873-26-000010",
    url: "https://www.sec.gov/Archives/edgar/data/2058873/000205887326000010/q-20251231.htm",
    exchange: 9,
  },
  {
    ticker: "DD",
    date: "2025-12-31",
    accession: "0001666700-26-000013",
    url: "https://www.sec.gov/Archives/edgar/data/1666700/000166670026000013/dd-20251231.htm",
    exchange: 11,
    discontinued: [852, -313, -118],
  },
  {
    ticker: "IFF",
    date: "2025-12-31",
    accession: "0000051253-26-000006",
    url: "https://www.sec.gov/Archives/edgar/data/51253/000005125326000006/iff-20251231.htm",
    exchange: 91,
  },
  {
    ticker: "JPM",
    date: "2025-12-31",
    accession: "0001628280-26-008131",
    url: "https://www.sec.gov/Archives/edgar/data/19617/000162828026008131/jpm-20251231.htm",
    exchange: 17835,
  },
  {
    ticker: "MRNA",
    date: "2025-12-31",
    accession: "0001682852-26-000033",
    url: "https://www.sec.gov/Archives/edgar/data/1682852/000168285226000033/mrna-20251231.htm",
    exchange: 2,
  },
  {
    ticker: "PLD",
    date: "2025-12-31",
    accession: "0001193125-26-051453",
    url: "https://www.sec.gov/Archives/edgar/data/1045609/000119312526051453/pld-20251231.htm",
    exchange: 12.688,
  },
  {
    ticker: "MET",
    date: "2025-12-31",
    accession: "0001099219-26-000013",
    url: "https://www.sec.gov/Archives/edgar/data/1099219/000109921926000013/met-20251231.htm",
    exchange: 316,
  },
];
export function cashBridge(c: CompanyFinancials) {
  const cf = c.annual.cashFlowStatements.at(-1);
  if (
    !cf?.netChangeInCash ||
    !cf.operatingCashFlow ||
    !cf.investingCashFlow ||
    !cf.financingCashFlow ||
    c.currency !== "USD"
  )
    return null;
  const source = cf.netChangeInCash.source;
  if (source.kind !== "reported") return null;
  const ref = reconciliations.find(
    (r) => r.ticker === c.identity.ticker && r.date === cf.date && r.accession === c.filings[source.filing]?.accession,
  );
  const activities = [cf.operatingCashFlow, cf.investingCashFlow, cf.financingCashFlow];
  const total = activities.reduce((s, v) => s + v.value, 0) / 1e6;
  const net = cf.netChangeInCash.value / 1e6;
  const components = [...(ref ? [ref.exchange] : []), ...(ref?.discontinued ?? [])];
  const residual = net - total - components.reduce((a, b) => a + b, 0);
  return {
    date: cf.date,
    total,
    net,
    ref,
    residual,
    continuing: activities.some((v) => v.source.kind === "reported" && v.source.tag.endsWith("ContinuingOperations")),
  };
}
