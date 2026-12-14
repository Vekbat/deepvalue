import { expect, it, vi } from "vitest";
import type { EdgarClient } from "@/data/providers/edgar/client";
import { EdgarProvider } from "@/data/providers/edgar/provider";

// Synthetic Q1 filing. Company Facts stops at the previous December 10-K.
// The overlapping asset total establishes agreement with the registrant.
const cik = "0000123456";
const ids = ["0000123456-25-000001", "0000123456-26-000001", "0000123456-26-000002"];
const filed = ["2025-02-14", "2026-02-13", "2026-05-01"];
const period = ["2024-12-31", "2025-12-31", "2026-03-31"];
const recent = {
  accessionNumber: ids, reportDate: period, filingDate: filed, isXBRL: [1, 1, 1],
  form: ["10-K", "10-K", "10-Q"], acceptanceDateTime: filed.map(d => d + "T18:00:00Z"),
};
const annual = (val: number, duration = false) => ({ units: { USD: [0, 1].map(i => ({
  accn: ids[i], filed: filed[i], end: period[i], form: "10-K", val, fy: 2024 + i, fp: "FY",
  ...(duration ? { start: period[i].slice(0,4) + "-01-01" } : {}),
})) } });
const facts = { cik: Number(cik), facts: { "us-gaap": {
  Assets: annual(500), Revenues: annual(1000,true), NetIncomeLoss: annual(100,true),
  OperatingIncomeLoss: annual(150,true), LiabilitiesAndStockholdersEquity: annual(500),
} } };
const cash = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
function fixture(balance = 550, financing = -5, opening = 100) {
  const amount = (name: string, val: number, context = "ytd", unit = "usd") =>
    `<g:${name} contextRef="${context}" unitRef="${unit}" decimals="INF">${val}</g:${name}>`;
  const xml = `<x:xbrl xmlns:x="http://www.xbrl.org/2003/instance" xmlns:g="http://fasb.org/us-gaap/2026">
    <x:unit id="usd"><x:measure>USD</x:measure></x:unit>
    <x:unit id="eps"><x:divide><x:unitNumerator><x:measure>USD</x:measure></x:unitNumerator>
      <x:unitDenominator><x:measure>shares</x:measure></x:unitDenominator></x:divide></x:unit>
    <x:context id="prior"><x:period><x:instant>2025-12-31</x:instant></x:period></x:context>
    <x:context id="close"><x:period><x:instant>2026-03-31</x:instant></x:period></x:context>
    <x:context id="ytd"><x:period><x:startDate>2026-01-01</x:startDate><x:endDate>2026-03-31</x:endDate></x:period></x:context>
    ${amount("Assets",500,"prior")}${amount("Assets",550,"close")}${amount("LiabilitiesAndStockholdersEquity",balance,"close")}
    ${amount(cash,opening,"prior")}${amount(cash,120,"close")}
    ${amount("Revenues",300)}${amount("OperatingIncomeLoss",50)}${amount("NetIncomeLoss",40)}${amount("EarningsPerShareDiluted",2,"ytd","eps")}
    ${amount("NetCashProvidedByUsedInOperatingActivities",35)}${amount("NetCashProvidedByUsedInInvestingActivities",-10)}
    ${amount("NetCashProvidedByUsedInFinancingActivities",financing)}${amount(cash+"PeriodIncreaseDecreaseIncludingExchangeRateEffect",20)}
  </x:xbrl>`;
  const getText = vi.fn(async (url: string) => {
    if (url.endsWith("/000012345626000002/fixture_htm.xml")) return xml;
    throw Error("Unexpected document");
  });
  const provider = new EdgarProvider({
    getText,
    async getJson(url: string) {
      if (url.includes("company_tickers")) return {0:{ticker:"FIX",cik_str:Number(cik),title:"Fixture"}};
      if (url.includes("submissions")) return {cik, filings:{recent}};
      if (url.includes("companyfacts")) return facts;
      if (url.endsWith("/000012345626000002/index.json")) return { directory:{item:[{name:"fixture_htm.xml"}]} };
      throw Error("Unexpected SEC request");
    },
  } as unknown as EdgarClient);
  return { provider, getText };
}

const window = {previousSession:"2026-04-24",session:"2026-05-01"};
it("recovers the exact missing original from its instance and retains acceptance and reported sources", async () => {
  const {provider} = fixture();
  const result = await provider.getFinancials("FIX",window);
  expect(result.quarterly.incomeStatements.at(-1)).toMatchObject({
    date:period[2],revenue:{value:300,source:{kind:"reported",tag:"Revenues"}},
  });
  expect(result.filings).toContainEqual({accession:ids[2],filed:filed[2],form:"10-Q",accepted:"2026-05-01T18:00:00Z"});
  expect(result.warnings.some(w => w.code === "filing-read-from-instance")).toBe(true);
});

it("never requests a deferred report or accepts a broken instance bridge", async () => {
  const {provider,getText} = fixture();
  await provider.getFinancials("FIX",{...window,session:"2026-04-30"});
  expect(getText).not.toHaveBeenCalled();
  await expect(fixture(551).provider.getFinancials("FIX",window)).rejects.toThrow("Unbalanced instance");
  await expect(fixture(550,-4).provider.getFinancials("FIX",window)).rejects.toThrow("cash movement");
  await expect(fixture(550,-5,99).provider.getFinancials("FIX",window)).rejects.toThrow("cash balances");
});
