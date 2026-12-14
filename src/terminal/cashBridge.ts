import type { CompanyFinancials } from "@/data/model";
import { reportedCashReference } from "@/data/mapping/cashEvidence";
// Consolidated statements of cash flows, USD millions. PLD reports USD thousands.
// Include only lines separately disclosed and excluded from the saved activities.
export const reconciliations: {
  ticker: string;
  date: string;
  accession: string;
  url: string;
  exchange?: number;
  discontinued?: number[];
}[] = [
  {
    ticker: "HCA",
    date: "2025-12-31",
    accession: "0001193125-26-044769",
    url: "https://www.sec.gov/Archives/edgar/data/860730/000119312526044769/hca-20251231.htm",
    exchange: 9,
  },
  {
    ticker: "C",
    date: "2025-12-31",
    accession: "0000831001-26-000011",
    url: "https://www.sec.gov/Archives/edgar/data/831001/000083100126000011/c-20251231.htm",
    exchange: 10930,
  },
  {
    ticker: "GS",
    date: "2025-12-31",
    accession: "0000886982-26-000091",
    url: "https://www.sec.gov/Archives/edgar/data/886982/000088698226000091/gs-20251231.htm",
    exchange: 5448,
  },
  {
    ticker: "BAC",
    date: "2025-12-31",
    accession: "0000070858-26-000157",
    url: "https://www.sec.gov/Archives/edgar/data/70858/000007085826000157/bac-20251231.htm",
    exchange: 4327,
  },
  {
    ticker: "BAX",
    date: "2025-12-31",
    accession: "0001628280-26-007733",
    url: "https://www.sec.gov/Archives/edgar/data/10456/000162828026007733/bax-20251231.htm",
    exchange: 84,
    discontinued: [-106, 3305],
  },
  {
    ticker: "MS",
    date: "2025-12-31",
    accession: "0000895421-26-000086",
    url: "https://www.sec.gov/Archives/edgar/data/895421/000089542126000086/ms-20251231.htm",
    exchange: 3219,
  },
  {
    ticker: "AMD",
    date: "2025-12-27",
    accession: "0000002488-26-000018",
    url: "https://www.sec.gov/Archives/edgar/data/2488/000000248826000018/amd-20251227.htm",
    discontinued: [1216, 1318],
  },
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
export function cashReference(c: CompanyFinancials, cf: CompanyFinancials["annual"]["cashFlowStatements"][number]): typeof reconciliations[number] | undefined {
  const source = cf.netChangeInCash?.source;
  if (source?.kind !== "reported") return;
  return reconciliations.find(
    (r) => r.ticker === c.identity.ticker && r.date === cf.date && r.accession === c.filings[source.filing]?.accession,
  ) ?? reportedCashReference(c, cf);
}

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
  const ref = cashReference(c,cf);
  const activities = [cf.operatingCashFlow, cf.investingCashFlow, cf.financingCashFlow];
  const total = activities.reduce((s, v) => s + v.value, 0) / 1e6;
  const net = cf.netChangeInCash.value / 1e6;
  const components = [...(ref?.exchange !== undefined ? [ref.exchange] : []), ...(ref?.discontinued ?? [])];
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

// These are explanations of reported balance-sheet components, not
// valuation adjustments. Never carry a note into a different filing.
export const balanceNotes = [
  {
    ticker: "AEP", accession: "0000004904-26-000072",
    url: "https://www.sec.gov/Archives/edgar/data/4904/000000490426000072/aep-20260930.htm",
    note: "The filing shows $76m of contingently redeemable performance share awards between liabilities and equity. This explains the $76m gap in the saved components. Review potential overlap with dilution before adjusting value.",
  },
  {
    ticker: "LH", accession: "0000920148-26-000222",
    url: "https://www.sec.gov/Archives/edgar/data/920148/000092014826000222/lh-20260930.htm",
    note: "The filing presents $16.1m of noncontrolling interest outside shareholders’ equity. The saved balance sheet omits this separate claim. Review it before relying on the equity bridge.",
  },
  {
    ticker: "GEHC", accession: "0001932393-26-000059",
    url: "https://www.sec.gov/Archives/edgar/data/1932393/000193239326000059/gehc-20260930.htm",
    note: "The filed components exceed assets by $2m at displayed precision. They include $234m of redeemable and $17m of other noncontrolling interests. Both are already included in the saved $251m claim.",
  },
];

export function balanceNote(c: CompanyFinancials) {
  const sheet = c.ltm.balanceSheet;
  const source = sheet?.totalAssets?.source;
  if (sheet?.date !== "2026-09-30" || source?.kind !== "reported" || c.currency !== "USD") return null;
  return balanceNotes.find((n) => n.ticker === c.identity.ticker && n.accession === c.filings[source.filing]?.accession) ?? null;
}
