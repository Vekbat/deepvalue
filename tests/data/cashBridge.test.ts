import { expect, it } from "vitest";
import { loadSnapshot } from "@/data/providers/demo";
import { balanceNote, cashBridge } from "@/terminal/cashBridge";

it.each([
  ["HCA", 9], ["C", 10930], ["GS", 5448], ["BAC", 4327], ["BAX", 3283], ["MS", 3219], ["AMD", 2534],
] as const)("explains %s cash movement only for the verified 10-K", async (ticker, difference) => {
  const company = (await loadSnapshot(ticker))!.financials;
  const bridge = cashBridge(company)!;
  expect(bridge.net - bridge.total).toBeCloseTo(difference, 6);
  expect(bridge.ref?.url).toContain(bridge.ref!.accession.replaceAll("-", ""));
  expect(Math.abs(bridge.residual)).toBeLessThan(1e-6); // $1 on amounts in USD millions
  const other = { ...company, filings: company.filings.map((f) => ({ ...f, accession: "changed" })) };
  expect(cashBridge(other)?.residual).toBeCloseTo(difference, 6);
});

it.each([["AEP", 76], ["LH", 16.1], ["GEHC", -2]] as const)("scopes the %s component note to the filed balance", async (ticker, gap) => {
  const company = (await loadSnapshot(ticker))!.financials;
  const b = company.ltm.balanceSheet!;
  const claims = [b.totalLiabilities, b.totalStockholdersEquity, b.minorityInterest, b.temporaryEquity]
    .flatMap(v => v ? [v.value] : []).reduce((a, b) => a + b);
  expect((b.totalAssets!.value - claims) / 1e6).toBeCloseTo(gap, 6);
  expect(balanceNote(company)?.ticker).toBe(ticker);
  expect(balanceNote({ ...company, filings: [] })).toBeNull();
});
