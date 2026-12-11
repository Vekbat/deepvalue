import { describe, expect, it } from "vitest";
import { buildCompanyFinancials, type CompanyFactsJson, type RawFact } from "@/data/mapping/build";
import { classLabel, sharesByClass } from "@/data/mapping/shareClasses";
import type { CompanyIdentity } from "@/data/model";
import type { InstanceFact } from "@/data/providers/edgar/instance";

const CLASS = "us-gaap:StatementClassOfStockAxis";
const fact = (concept: string, end: string, value: number | null, member: string, extra: Partial<InstanceFact> = {}): InstanceFact => ({
  concept,
  value,
  unit: value === null ? null : "shares",
  end,
  decimals: value === null ? null : "INF",
  dimensions: { [CLASS]: member },
  ...extra,
});
const cover = (end: string, value: number, member: string): InstanceFact => fact("dei:EntityCommonStockSharesOutstanding", end, value, member);
const balance = (end: string, value: number, member: string): InstanceFact => fact("us-gaap:CommonStockSharesOutstanding", end, value, member);
const symbol = (text: string, member: string): InstanceFact => fact("dei:TradingSymbol", "2026-09-30", null, member, { start: "2026-01-01", text });
const converted = (concept: "Converted1" | "Issued1", value: number, member: string): InstanceFact =>
  fact(`us-gaap:ConversionOfStockShares${concept}`, "2026-09-30", value, member, { start: "2026-01-01" });

/** Berkshire Hathaway's 10-Q for the quarter to 2026-09-30 (0001193125-26-452412), as its instance tags it. */
const BERKSHIRE: InstanceFact[] = [
  symbol("BRK.A", "us-gaap:CommonClassAMember"),
  symbol("BRK.B", "us-gaap:CommonClassBMember"),
  symbol("BRK27", "brka:MOnePointOneTwoFiveSeniorNotesDueTwoThousandTwentySevenMember"),
  cover("2026-10-28", 480_476, "us-gaap:CommonClassAMember"),
  cover("2026-10-28", 1_403_805_594, "us-gaap:CommonClassBMember"),
  balance("2026-09-30", 481_584, "us-gaap:CommonClassAMember"),
  balance("2026-09-30", 1_405_974_025, "us-gaap:CommonClassBMember"),
  balance("2026-09-30", 1_418_900, "brka:EquivalentClassAMember"),
  converted("Converted1", -29_204, "us-gaap:CommonClassAMember"),
  converted("Converted1", 43_806_000, "us-gaap:CommonClassBMember"),
  converted("Issued1", -29_204, "us-gaap:CommonClassAMember"),
  converted("Issued1", 43_806_000, "us-gaap:CommonClassBMember"),
];

/** Ares Management's 10-Q for the quarter to 2026-09-30 (0001628280-26-071628): four common classes and a preferred on the cover. */
const ARES: InstanceFact[] = [
  cover("2026-11-02", 224_138_030, "us-gaap:CommonClassAMember"),
  cover("2026-11-02", 3_489_911, "us-gaap:NonvotingCommonStockMember"),
  cover("2026-11-02", 1_000, "us-gaap:CommonClassBMember"),
  cover("2026-11-02", 102_689_992, "us-gaap:CommonClassCMember"),
  cover("2026-11-02", 30_000_000, "ares:SeriesBMandatoryConvertiblePreferredStockMember"),
  // The same count for the operating group, which carries a second dimension: not read.
  { ...balance("2026-09-30", 224_109_437, "us-gaap:CommonClassAMember"), dimensions: { [CLASS]: "us-gaap:CommonClassAMember", "dei:LegalEntityAxis": "ares:AresOperatingGroupMember" } },
];

describe("sharesByClass", () => {
  it("counts Berkshire in Class B equivalents: the conversions it tags give 1,500 Class B shares a Class A share", () => {
    const result = sharesByClass(BERKSHIRE, { ticker: "BRK-B", balanceDate: "2026-09-30", anchors: [null, null] });
    expect(result?.count).toMatchObject({ value: 480_476 * 1_500 + 1_403_805_594, end: "2026-10-28" });
    expect(result?.count?.value).toBe(2_124_519_594);
    expect(result?.count?.tag).toBe(
      "dei:EntityCommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassAMember] × 1,500 + dei:EntityCommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassBMember]",
    );
    expect(result?.count?.note).toContain("in Common Class B equivalents (a Common Class A share converts into 1,500 Common Class B shares");
  });

  it("counts Berkshire's Class A ticker in Class A equivalents", () => {
    const result = sharesByClass(BERKSHIRE, { ticker: "BRK.A", balanceDate: "2026-09-30", anchors: [] });
    expect(result?.count?.value).toBe(Math.round(480_476 + 1_403_805_594 / 1_500));
  });

  it("will not guess the basis when a ratio is stated but no class's trading symbol is the ticker", () => {
    const result = sharesByClass(BERKSHIRE, { ticker: "BERK", balanceDate: "2026-09-30", anchors: [] });
    expect(result).toEqual({ count: null, reason: "the filing states a conversion ratio between its classes, but no class's trading symbol is BERK" });
  });

  it("sums Ares's common classes one for one, the operating group units' Class C included, and leaves out its preferred", () => {
    const result = sharesByClass(ARES, { ticker: "ARES", balanceDate: "2026-09-30", anchors: [] });
    expect(result?.count?.value).toBe(224_138_030 + 3_489_911 + 1_000 + 102_689_992);
    expect(result?.count?.note).toBe(
      "The cover page of the filing states shares only by class; the classes summed: Common Class A 224,138,030 + Nonvoting Common Stock 3,489,911 + Common Class B 1,000 + Common Class C 102,689,992, one for one",
    );
  });

  it("leaves out a class the balance sheet shows none of at its date (Airbnb's Class H)", () => {
    const facts = [
      cover("2026-10-15", 424_579_862, "us-gaap:CommonClassAMember"),
      cover("2026-10-15", 162_962_335, "us-gaap:CommonClassBMember"),
      cover("2026-10-15", 0, "us-gaap:CommonClassCMember"),
      cover("2026-10-15", 9_200_000, "abnb:CommonClassHMember"),
      balance("2026-09-30", 426_000_000, "us-gaap:CommonClassAMember"),
      balance("2026-09-30", 163_000_000, "us-gaap:CommonClassBMember"),
      balance("2026-09-30", 0, "abnb:CommonClassHMember"),
    ];
    const result = sharesByClass(facts, { ticker: "ABNB", balanceDate: "2026-09-30", anchors: [597_000_000, 589_000_000] });
    expect(result?.count?.value).toBe(587_542_197);
    expect(result?.count?.note).toContain("left out: Common Class H (9,200,000; none outstanding on the balance sheet at 2026-09-30)");
  });

  it("gives no count when the classes are far from the company's own share counts (Accenture's cover counts shares it holds)", () => {
    const facts = [cover("2026-10-02", 668_722_814, "us-gaap:CommonClassAMember"), cover("2026-10-02", 300_673, "acn:CommonClassXMember")];
    const result = sharesByClass(facts, { ticker: "ACN", balanceDate: "2026-08-31", anchors: [617_498_483, 612_481_327] });
    expect(result?.count).toBeNull();
    expect(result && "reason" in result ? result.reason : "").toContain("more than 5% from the company's own latest share counts (617,498,483, 612,481,327)");
  });

  it("reads the balance sheet's classes at its date when the cover page has none, and nothing when neither has a class", () => {
    const facts = [balance("2026-09-30", 100, "us-gaap:CommonClassAMember"), balance("2026-09-30", 20, "us-gaap:CommonClassBMember"), balance("2025-12-31", 99, "us-gaap:CommonClassAMember")];
    const result = sharesByClass(facts, { ticker: "X", balanceDate: "2026-09-30", anchors: [118] });
    expect(result?.count).toMatchObject({ value: 120, end: "2026-09-30" });
    expect(result?.count?.note).toMatch(/^The balance sheet at 2026-09-30 states shares only by class/);
    expect(sharesByClass([], { ticker: "X", balanceDate: "2026-09-30", anchors: [] })).toBeNull();
    // A cover page for another period (more than 120 days on) is not this balance sheet's.
    expect(sharesByClass([cover("2027-03-01", 5, "us-gaap:CommonClassAMember")], { ticker: "X", balanceDate: "2026-09-30", anchors: [] })).toBeNull();
  });

  it("names a class from its member", () => {
    expect(classLabel("us-gaap:CommonClassAMember")).toBe("Common Class A");
    expect(classLabel("us-gaap:NonvotingCommonStockMember")).toBe("Nonvoting Common Stock");
  });
});

describe("the latest balance sheet's share count from a filing that states it only by class", () => {
  const identity: CompanyIdentity = { ticker: "BRK-B", cik: "0001067983", name: "Test", sic: "6331", sicDescription: null, exchange: "NYSE", fiscalYearEnd: "1231" };
  const row = (start: string | undefined, end: string, val: number, accn: string, form: string, filed: string): RawFact => ({ ...(start ? { start } : {}), end, val, accn, form, filed });
  const K = ["0000000001-26-000001", "10-K", "2026-02-15"] as const;
  const Q = ["0000000001-26-000013", "10-Q", "2026-11-01"] as const;
  const usd = (rows: RawFact[]) => ({ units: { USD: rows } });
  const facts: CompanyFactsJson = {
    facts: {
      "us-gaap": {
        Revenues: usd([row("2025-01-01", "2025-12-31", 400, ...K), row("2026-01-01", "2026-09-30", 330, ...Q), row("2025-01-01", "2025-09-30", 290, ...Q)]),
        NetIncomeLoss: usd([row("2025-01-01", "2025-12-31", 40, ...K), row("2026-01-01", "2026-09-30", 33, ...Q), row("2025-01-01", "2025-09-30", 29, ...Q)]),
        Assets: usd([row(undefined, "2025-12-31", 1000, ...K), row(undefined, "2026-09-30", 1100, ...Q)]),
        LiabilitiesAndStockholdersEquity: usd([row(undefined, "2025-12-31", 1000, ...K), row(undefined, "2026-09-30", 1100, ...Q)]),
      },
    },
  };
  const options = { identity, facts, retrievedAt: "2026-12-11T00:00:00.000Z" };

  it("is unset without the filing's own facts, and their sum, linked to the filing, with them", () => {
    expect(buildCompanyFinancials(options).ltm.balanceSheet?.sharesOutstanding ?? null).toBeNull();
    const built = buildCompanyFinancials({ ...options, shareClasses: { accession: Q[0], form: Q[1], filed: Q[2], facts: BERKSHIRE } });
    const shares = built.ltm.balanceSheet?.sharesOutstanding;
    expect(shares?.value).toBe(2_124_519_594);
    expect(shares?.source).toMatchObject({ kind: "reported", taxonomy: "filing", end: "2026-10-28" });
    if (shares?.source.kind !== "reported") throw new Error("not reported");
    expect(built.filings[shares.source.filing]).toMatchObject({ accession: Q[0], form: "10-Q" });
  });
});
