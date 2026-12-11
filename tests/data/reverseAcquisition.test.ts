// A reverse acquisition (ASC 805): the legal acquirer keeps its CIK and ticker, but its statements from the merger on
// are the accounting acquirer's history. The provider reads that history from the accounting acquirer's own filings,
// restated in the company's shares by the exchange ratio, and the company's own filings only from the merger on.

import { describe, expect, it } from "vitest";
import type { CompanyFactsJson, RawFact } from "@/data/mapping/build";
import type { SubmissionsJson } from "@/data/providers/edgar/provider";
import {
  agreesAsAccountingAcquirer,
  factsFiledSince,
  filingsToRead,
  joinReverseAcquisitionFilings,
  mergeFacts,
  restateAccountingAcquirer,
  REVERSE_ACQUISITIONS,
  type ReverseAcquisition,
} from "@/data/providers/edgar/provider";

const deal: ReverseAcquisition = { cik: "0000000002", name: "Acquirer Co", closed: "2026-08-17", exchangeRatio: 2.5, note: "test deal" };

const row = (val: number, end: string, accn: string, filed: string, start?: string): RawFact => ({ val, end, accn, filed, form: "10-Q", ...(start ? { start } : {}) });
const factsOf = (tags: Record<string, Record<string, RawFact[]>>): CompanyFactsJson => ({
  entityName: "X",
  facts: { "us-gaap": Object.fromEntries(Object.entries(tags).map(([tag, units]) => [tag, { units }])) },
});

describe("reverse acquisitions", () => {
  it("lists Vivmark (Equity Residential's CIK) with AvalonBay as the accounting acquirer at 2.793", () => {
    expect(REVERSE_ACQUISITIONS["0000906107"]).toMatchObject({ cik: "0000915912", closed: "2026-08-17", exchangeRatio: 2.793 });
    expect(REVERSE_ACQUISITIONS["0000906107"]!.note).toContain("0001193125-26-453735");
  });

  it("restates the accounting acquirer's share counts and per-share figures by the exchange ratio, and marks its CIK", () => {
    const acquirer = factsOf({
      Revenues: { USD: [row(100, "2025-12-31", "a-1", "2026-02-01", "2025-01-01")] },
      WeightedAverageNumberOfDilutedSharesOutstanding: { shares: [row(40, "2025-12-31", "a-1", "2026-02-01", "2025-01-01")] },
      EarningsPerShareDiluted: { "USD/shares": [row(5, "2025-12-31", "a-1", "2026-02-01", "2025-01-01")] },
    });
    const restated = restateAccountingAcquirer(acquirer, deal);
    const us = restated.facts["us-gaap"]!;
    expect(us.Revenues!.units!.USD![0]).toMatchObject({ val: 100, cik: deal.cik });
    expect(us.WeightedAverageNumberOfDilutedSharesOutstanding!.units!.shares![0]!.val).toBe(100);
    expect(us.EarningsPerShareDiluted!.units!["USD/shares"]![0]!.val).toBe(2);
    expect(us.EarningsPerShareDiluted!.units!["USD/shares"]![0]!.note).toContain("divided by the exchange ratio of 2.5");
    // The input is not changed.
    expect(acquirer.facts["us-gaap"]!.WeightedAverageNumberOfDilutedSharesOutstanding!.units!.shares![0]!.val).toBe(40);
  });

  it("keeps only the company's own facts filed from the merger on", () => {
    const own = factsOf({ Revenues: { USD: [row(1, "2026-06-30", "o-1", "2026-08-01"), row(2, "2026-09-30", "o-2", "2026-11-09")] }, Assets: { USD: [row(3, "2026-06-30", "o-1", "2026-08-01")] } });
    const kept = factsFiledSince(own, deal.closed);
    expect(kept.facts["us-gaap"]!.Revenues!.units!.USD!.map((r) => r.accn)).toEqual(["o-2"]);
    expect(kept.facts["us-gaap"]!.Assets).toBeUndefined();
  });

  it("joins the acquirer's filings before the merger and the company's since, newest first, each with its filer's CIK", () => {
    const recent = (rows: [string, string, string][]) => ({
      accessionNumber: rows.map((r) => r[0]),
      form: rows.map((r) => r[1]),
      filingDate: rows.map((r) => r[2]),
      reportDate: rows.map(() => ""),
      isXBRL: rows.map(() => 1),
      items: rows.map(() => ""),
      primaryDocDescription: rows.map(() => ""),
    });
    const company: SubmissionsJson = { name: "Company", filings: { recent: recent([["c-q3", "10-Q", "2026-11-09"], ["c-q2", "10-Q", "2026-08-01"], ["c-k", "10-K", "2026-02-20"]]) } } as SubmissionsJson;
    const acquirer: SubmissionsJson = { name: "Acquirer", filings: { recent: recent([["a-15", "15-15D", "2026-09-16"], ["a-q2", "10-Q", "2026-07-30"], ["a-k", "10-K", "2026-02-27"]]) } } as SubmissionsJson;
    const joined = joinReverseAcquisitionFilings(company, acquirer, deal, "0000000001");
    expect(joined.name).toBe("Company");
    expect(joined.filings!.recent!.accessionNumber).toEqual(["c-q3", "a-q2", "a-k"]);
    expect(joined.filings!.recent!.cik).toEqual(["0000000001", deal.cik, deal.cik]);
    // The filings to read carry the folder each sits in.
    expect(filingsToRead("0000000001", joined).map((f) => [f.accession, f.cik])).toEqual([
      ["a-k", deal.cik],
      ["c-q3", "0000000001"],
      ["a-q2", deal.cik],
    ]);
  });

  it("takes a filing since the merger as the company's when revenue, net income and diluted shares agree with the history", () => {
    const history = mergeFacts(
      restateAccountingAcquirer(
        factsOf({
          Revenues: { USD: [row(766.8, "2025-09-30", "a-q3", "2025-11-01", "2025-07-01")] },
          NetIncomeLoss: { USD: [row(381.3, "2025-09-30", "a-q3", "2025-11-01", "2025-07-01")] },
          WeightedAverageNumberOfDilutedSharesOutstanding: { shares: [row(40, "2025-09-30", "a-q3", "2025-11-01", "2025-07-01")] },
        }),
        deal,
      ),
      factsOf({}),
    );
    const filing = (revenue: number) =>
      factsOf({
        Revenues: { USD: [row(revenue, "2025-09-30", "c-q3", "2026-11-09", "2025-07-01"), row(1500, "2026-09-30", "c-q3", "2026-11-09", "2026-07-01")] },
        NetIncomeLoss: { USD: [row(381.3, "2025-09-30", "c-q3", "2026-11-09", "2025-07-01")] },
        WeightedAverageNumberOfDilutedSharesOutstanding: { shares: [row(100.4, "2025-09-30", "c-q3", "2026-11-09", "2025-07-01")] },
      });
    expect(agreesAsAccountingAcquirer("c-q3", filing(766.8), history)).toEqual({ agreed: 3, compared: 3 });
    // A comparative that is not the acquirer's (the legal acquirer's own history) is refused.
    expect(agreesAsAccountingAcquirer("c-q3", filing(700), history)).toBeNull();
    // A filing with no comparative for one of the three is refused.
    const noShares = filing(766.8);
    delete noShares.facts["us-gaap"]!.WeightedAverageNumberOfDilutedSharesOutstanding;
    expect(agreesAsAccountingAcquirer("c-q3", noShares, history)).toBeNull();
  });
});
