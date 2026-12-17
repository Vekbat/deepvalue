import { expect, it, vi } from "vitest";
import { EdgarClient, EdgarNotFoundError } from "@/data/providers/edgar/client";
import { EdgarProvider } from "@/data/providers/edgar/provider";
import { IssuerDataError, ProviderUnavailableError } from "@/data/providers/types";
import { containedFailure } from "../../scripts/refresh/liveFilings";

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
type Listing = (url: string) => Promise<unknown>;
const listed: Listing = async () => ({ directory:{item:[{name:"fixture_htm.xml"}]} });
function fixture(balance = 550, financing = -5, opening = 100, listing = listed) {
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
      if (url.endsWith("/000012345626000002/index.json")) return listing(url);
      // The other filings' folders hold no listing or MetaLinks here: the SEC answers 404.
      if (url.includes("/Archives/edgar/data/")) throw new EdgarNotFoundError(url);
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

it("stops recovery when the instance URL serves a well-formed HTML error page", async () => {
  const { provider, getText } = fixture();
  getText.mockResolvedValueOnce("<html>Service unavailable</html>");
  const error = await provider.getFinancials("FIX", window).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  expect(containedFailure(error)).toBe(false);
});

it("contains the issuer only for a condition of its own data, never for an outage or an error in the code (review of 7290d3c3)", async () => {
  const failure = (listing = listed, balance = 550, at = window) =>
    fixture(balance, -5, 100, listing).provider.getFinancials("FIX", at).then(() => null, (error: unknown) => error);
  // The instance does not balance: the issuer's own data, so the issuer is contained.
  const unbalanced = await failure(listed, 551);
  expect([unbalanced instanceof IssuerDataError, containedFailure(unbalanced)]).toEqual([true, true]);
  // The SEC has no folder listing for the report (404): its facts are pending, the issuer's own condition.
  const pending = await failure(async (url) => { throw new EdgarNotFoundError(url); });
  expect([(pending as Error).message, containedFailure(pending)]).toEqual(["Pending SEC facts for " + ids[2], true]);
  // The folder listing answers 503 three times: an outage, never read as a missing instance, and the step stops.
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
  const sec = new EdgarClient({ contactEmail: "fixture@example.invalid", fetchImpl, sleep: async () => {},
    cacheDir: "/nonexistent/deepvalue-test-cache" });
  const outage = await failure((url) => sec.getJson(url, 0));
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  expect([outage instanceof ProviderUnavailableError, (outage as Error).message, containedFailure(outage)])
    .toEqual([true, "The SEC's data service returned an error (HTTP 503). Try again shortly.", false]);
  // A page that is not the listing (HTML served with a 200) stops the step too.
  const html = vi.fn<typeof fetch>(async () => new Response("<html>Service unavailable</html>", { status: 200, headers: { "content-type": "text/html" } }));
  const page = await failure((url) => new EdgarClient({ contactEmail: "fixture@example.invalid", fetchImpl: html, sleep: async () => {},
    cacheDir: "/nonexistent/deepvalue-test-cache" }).getJson(url, 0));
  expect([page instanceof SyntaxError, containedFailure(page)]).toEqual([true, false]);
  // A reversed filing window is an error in the caller, a plain Error: the step stops.
  const reversed = await failure(listed, 550, { previousSession: "2026-05-01", session: "2026-04-24" });
  expect([(reversed as Error).message, containedFailure(reversed)]).toEqual(["Reversed filing window", false]);
});
