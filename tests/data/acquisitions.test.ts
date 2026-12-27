import { describe, expect, it } from "vitest";
import { acquisitionSinceYearEnd } from "@/data/mapping/acquisitions";
import type { CompanyFinancials } from "@/data/model";
import copart from "@/data/demo/CPRT.json";

describe("an acquisition since the year end", () => {
  /** Martin Marietta: debt 5,323m at December 2025, 12,823m at September 2026. */
  function martin(debtAfter: number, sharesAfter = 61e6): CompanyFinancials {
    const sheet = (date: string, debt: number, shares: number) => ({
      date,
      totalDebt: { value: debt, source: { kind: "derived", formula: "x" } },
      sharesOutstanding: { value: shares, source: { kind: "derived", formula: "x" } },
      totalAssets: { value: 18_000e6, source: { kind: "derived", formula: "x" } },
    });
    return {
      annual: { balanceSheets: [sheet("2025-12-31", 5_323e6, 60.3e6)] },
      ltm: { balanceSheet: sheet("2026-09-30", debtAfter, sharesAfter) },
    } as unknown as CompanyFinancials;
  }
  const recent = {
    form: ["10-Q", "8-K", "8-K", "8-K"],
    accessionNumber: ["q", "0000950157-26-000946", "0000950157-26-000175", "old"],
    filingDate: ["2026-10-30", "2026-08-24", "2026-02-23", "2025-06-01"],
    reportDate: ["2026-09-30", "2026-08-21", "2026-02-23", "2025-05-30"],
    items: ["", "1.01,2.01,3.02,5.02,7.01,9.01", "2.01,7.01,9.01", "2.01"],
    primaryDocDescription: ["10-Q", "CURRENT REPORT", "CURRENT REPORT", "CURRENT REPORT"],
  };

  it("warns when an 8-K reports a completed acquisition and debt jumped", () => {
    const warning = acquisitionSinceYearEnd(martin(12_823e6), recent)!;
    expect(warning).toMatchObject({ code: "acquisition-since-year-end", severity: "warning", period: "LTM" });
    expect(warning.message).toContain("debt rose from 5,323m to 12,823m");
    expect(warning.message).toContain("an acquisition completed on 2026-08-21");
    expect(warning.message).toContain("0000950157-26-000946");
  });

  it("names the deal when the 8-K's description does", () => {
    const named = { ...recent, primaryDocDescription: ["10-Q", "Completion of the acquisition of Quikrete's aggregates business", "CURRENT REPORT", "x"] };
    expect(acquisitionSinceYearEnd(martin(12_823e6), named)!.message).toContain("after Completion of the acquisition of Quikrete's aggregates business (8-K filed 2026-08-24,");
  });

  it("carries the day the deal closed beside its message, whatever the 8-K is titled, and none where only the filing is dated", () => {
    const event = (change: Partial<typeof recent>) => acquisitionSinceYearEnd(martin(12_823e6), { ...recent, ...change })!.event;
    expect(event({})).toBe("2026-08-21");
    expect(event({ primaryDocDescription: ["10-Q", "Completion of the acquisition of Quikrete's aggregates business", "CURRENT REPORT", "x"] })).toBe("2026-08-21");
    expect(event({ reportDate: ["2026-09-30", "", "", ""] })).toBeUndefined();
  });

  it("stays quiet without a jump, without an Item 2.01 8-K since the year end, or when shares only split", () => {
    expect(acquisitionSinceYearEnd(martin(5_500e6), recent)).toBeNull();
    expect(acquisitionSinceYearEnd(martin(12_823e6), { ...recent, items: ["", "7.01", "8.01", "2.01"] })).toBeNull();
    expect(acquisitionSinceYearEnd(martin(5_323e6, 120.6e6), recent)).toBeNull();
    expect(acquisitionSinceYearEnd(martin(5_323e6, 80e6), recent)!.message).toContain("shares outstanding rose from 60.3m to 80.0m");
  });

  describe("paid in cash", () => {
    /** Copart's own balance sheets, as saved: the year end (July 31, 2026) and the first quarter after it (October 31). */
    const saved = copart.financials as unknown as CompanyFinancials;
    const yearEnd = saved.annual.balanceSheets.at(-1)!;
    const latest = saved.ltm.balanceSheet!;
    const copartWith = (change: (sheet: typeof latest) => typeof latest = (sheet) => sheet): CompanyFinancials =>
      ({ annual: { balanceSheets: [yearEnd] }, ltm: { balanceSheet: change(structuredClone(latest)) } }) as unknown as CompanyFinancials;
    // ACV closed on October 16, 2026 (Copart's 10-Q, 0001193125-26-492197). Its 8-K is not in the saved data, so the
    // accession here is a placeholder: the test is of the balance sheets, which are Copart's own.
    const acv = {
      form: ["10-Q", "8-K", "10-K"],
      accessionNumber: ["0001193125-26-492197", "placeholder-8-k", "0001193125-26-405731"],
      filingDate: ["2026-12-09", "2026-10-16", "2026-09-29"],
      reportDate: ["2026-10-31", "2026-10-16", "2026-07-31"],
      items: ["", "2.01,7.01,9.01", ""],
      primaryDocDescription: ["10-Q", "8-K", "10-K"],
    };
    const amount = (value: number) => ({ value, source: { kind: "derived" as const, formula: "test" } });

    it("flags Copart's cash purchase of ACV from its own balance sheets", () => {
      expect(yearEnd.date).toBe("2026-07-31");
      expect(latest.date).toBe("2026-10-31");
      // No jump in debt or shares: the existing tests could not see it (shares fell, on buybacks).
      expect(latest.totalDebt!.value).toBe(yearEnd.totalDebt!.value);
      expect(latest.sharesOutstanding!.value).toBeLessThan(yearEnd.sharesOutstanding!.value);
      const warning = acquisitionSinceYearEnd(copartWith(), acv)!;
      expect(warning).toMatchObject({ code: "acquisition-since-year-end", severity: "warning", period: "LTM" });
      expect(warning.message).toContain("goodwill and intangible assets rose from 562m to 2,461m while cash and short-term investments fell from 4,490m to 2,252m");
      expect(warning.message).toContain("an acquisition completed on 2026-10-16");
      expect(warning.message).toContain("not pro forma for the cash that paid for it");
      expect(warning.message).not.toMatch(/debt rose|shares outstanding rose|debt and shares/);
    });

    it("stays quiet for a buyback: cash falls, goodwill does not", () => {
      const buyback = copartWith((sheet) => ({ ...sheet, goodwill: yearEnd.goodwill, intangibleAssets: yearEnd.intangibleAssets }));
      expect(acquisitionSinceYearEnd(buyback, acv)).toBeNull();
    });

    it("stays quiet when goodwill rises without an Item 2.01 8-K since the year end", () => {
      expect(acquisitionSinceYearEnd(copartWith(), { ...acv, items: ["", "7.01,9.01", ""] })).toBeNull();
      expect(acquisitionSinceYearEnd(copartWith(), { ...acv, reportDate: ["2026-10-31", "2026-06-30", "2026-07-31"] })).toBeNull();
    });

    it("stays quiet when cash did not pay: goodwill rises but cash and short-term investments hold", () => {
      const held = copartWith((sheet) => ({ ...sheet, cashAndCashEquivalents: yearEnd.cashAndCashEquivalents, shortTermInvestments: yearEnd.shortTermInvestments }));
      expect(acquisitionSinceYearEnd(held, acv)).toBeNull();
    });

    it("stays quiet for a sale: goodwill falls and cash rises", () => {
      const sale = copartWith((sheet) => ({ ...sheet, goodwill: amount(300e6), intangibleAssets: amount(20e6), cashAndCashEquivalents: amount(3_000e6) }));
      expect(acquisitionSinceYearEnd(sale, acv)).toBeNull();
    });

    it("says nothing where a line is stated on one sheet only, rather than counting it as none", () => {
      expect(acquisitionSinceYearEnd(copartWith((sheet) => ({ ...sheet, shortTermInvestments: null })), acv)).toBeNull();
      expect(acquisitionSinceYearEnd(copartWith((sheet) => ({ ...sheet, goodwill: null })), acv)).toBeNull();
    });

    it("measures only the lines both sheets state, and names only those", () => {
      const noIntangibles = copartWith((sheet) => ({ ...sheet, intangibleAssets: null }));
      const bare = { annual: { balanceSheets: [{ ...yearEnd, intangibleAssets: null }] }, ltm: noIntangibles.ltm } as unknown as CompanyFinancials;
      const message = acquisitionSinceYearEnd(bare, acv)!.message;
      expect(message).toContain("goodwill rose from 511m to 1,629m while cash and short-term investments fell from 4,490m to 2,252m");
      expect(message).not.toContain("intangible");
      // Without short-term investments on either sheet, cash alone is measured: 1,908m to 1,478m does not fund 1,899m.
      const cashOnly = (cashAfter: number) => ({
        annual: { balanceSheets: [{ ...yearEnd, shortTermInvestments: null }] },
        ltm: { balanceSheet: { ...structuredClone(latest), shortTermInvestments: null, cashAndCashEquivalents: amount(cashAfter) } },
      }) as unknown as CompanyFinancials;
      expect(acquisitionSinceYearEnd(cashOnly(latest.cashAndCashEquivalents!.value), acv)).toBeNull();
      const funded = acquisitionSinceYearEnd(cashOnly(500e6), acv)!.message;
      expect(funded).toContain("goodwill and intangible assets rose from 562m to 2,461m while cash fell from 1,908m to 500m");
      expect(funded).not.toContain("short-term");
    });

    it("attributes only an original 8-K completed between the two balance sheets", () => {
      const filing = (change: Partial<Record<keyof typeof acv, string[]>>) => acquisitionSinceYearEnd(copartWith(), { ...acv, ...change });
      // Completed after the latest balance sheet: it cannot explain it.
      expect(filing({ reportDate: ["2026-10-31", "2026-11-05", "2026-07-31"], filingDate: ["2026-12-09", "2026-11-06", "2026-09-29"] })).toBeNull();
      expect(filing({ form: ["10-Q", "8-K/A", "10-K"] })).toBeNull();
      // Without an event date only the filing date is known. A filing after the balance sheet cannot place the deal
      // before it, and one filed within the lag after the year end cannot place it after the year end.
      expect(filing({ reportDate: ["2026-10-31", "", "2026-07-31"], filingDate: ["2026-12-09", "2026-11-06", "2026-09-29"] })).toBeNull();
      expect(filing({ reportDate: ["2026-10-31", "", "2026-07-31"], filingDate: ["2026-12-09", "2026-08-05", "2026-09-29"] })).toBeNull();
      expect(filing({ reportDate: ["2026-10-31", "", "2026-07-31"], filingDate: ["2026-12-09", "2026-10-20", "2026-09-29"] })!.message)
        .toContain("an acquisition reported on 2026-10-20 (8-K filed 2026-10-20");
      // An undated later filing never displaces a dated deal inside the period.
      const both = {
        form: ["10-Q", "8-K", "8-K", "10-K"],
        accessionNumber: ["0001193125-26-492197", "later-8-k", "placeholder-8-k", "0001193125-26-405731"],
        filingDate: ["2026-12-09", "2026-11-06", "2026-10-16", "2026-09-29"],
        reportDate: ["2026-10-31", "", "2026-10-16", "2026-07-31"],
        items: ["", "2.01,9.01", "2.01,7.01,9.01", ""],
        primaryDocDescription: ["10-Q", "8-K", "8-K", "10-K"],
      };
      const cited = acquisitionSinceYearEnd(copartWith(), both)!.message;
      expect(cited).toContain("an acquisition completed on 2026-10-16 (8-K filed 2026-10-16, placeholder-8-k");
      expect(cited).not.toContain("later-8-k");
      // A later dated disposal, plural or not, never takes the acquisition's place.
      for (const sale of ["Completion of asset sales", "Completion of sales of two subsidiaries", "Completion of sale of a division"]) {
        const later = { ...both, filingDate: ["2026-12-09", "2026-10-20", "2026-10-16", "2026-09-29"],
          reportDate: ["2026-10-31", "2026-10-20", "2026-10-16", "2026-07-31"], primaryDocDescription: ["10-Q", sale, "8-K", "10-K"] };
        expect(acquisitionSinceYearEnd(copartWith(), later)!.message, sale).toContain("completed on 2026-10-16 (8-K filed 2026-10-16, placeholder-8-k");
      }
      // Nor does one filed inside the period: its filing date does not date the deal.
      const inside = { ...both, filingDate: ["2026-12-09", "2026-10-20", "2026-10-16", "2026-09-29"] };
      expect(acquisitionSinceYearEnd(copartWith(), inside)!.message).toContain("completed on 2026-10-16 (8-K filed 2026-10-16, placeholder-8-k");
    });

    it("skips an Item 2.01 8-K that describes only a disposal", () => {
      const described = (text: string) => acquisitionSinceYearEnd(copartWith(), { ...acv, primaryDocDescription: ["10-Q", text, "10-K"] });
      for (const sale of ["Completion of sale of the European salvage business", "Divestiture of National Powersport Auctions",
        "Sale of previously acquired European subsidiary", "Completion of sale of division under asset purchase agreement",
        "European business sale completed", "Completion of the spin-off of Copart Europe", "Sold the UK business",
        "Completion of asset sales", "Completion of sales of two subsidiaries"])
        expect(described(sale), sale).toBeNull();
      expect(described("Completion of Acquisition or Disposition of Assets; sale of a subsidiary")).toBeNull();
      // "Sales" in a name or a division is not a sale.
      for (const bought of ["Completion of acquisition of ABC Sales, Inc.", "Acquisition of the sales division of ABC",
        "Completion of acquisition from the selling stockholders"])
        expect(described(bought)!.message, bought).toContain("after " + bought);
      expect(described("Completion of Acquisition or Disposition of Assets")!.message).toContain("after Completion of Acquisition or Disposition of Assets");
      expect(described("Completion of the acquisition of ACV Auctions")!.message).toContain("after Completion of the acquisition of ACV Auctions");
    });

    it("keeps naming debt and shares where they paid: the cash test runs only when neither jumped", () => {
      const levered = copartWith((sheet) => ({ ...sheet, totalDebt: amount(1_500e6) }));
      const message = acquisitionSinceYearEnd(levered, acv)!.message;
      expect(message).toContain("debt rose from 3m to 1,500m");
      expect(message).toContain("the debt and shares that paid for it");
      expect(message).not.toContain("goodwill and intangible assets rose");
    });
  });
});
