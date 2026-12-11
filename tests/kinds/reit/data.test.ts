import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import { sectorOf } from "@/data/sector";
import { REIT_LINES } from "@/data/sector/reit";
import { sectorTag } from "@/data/mapping/applySupplements";
import { REIT_RULES, recurringCapexShare, reitLines, type BasePeriod } from "@/data/mapping/sector/reit";
import { REIT_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/reit";
import { companyKind } from "@/data/kinds";
import { UNIVERSE } from "@/data/universe";
import { OPERATING_PARTNERSHIP_REITS, noiCheck, reitGates } from "../../../scripts/universe/kindGates/reit";

const fixture = (ticker: string): CompanyFinancials => JSON.parse(readFileSync(`tests/fixtures/kinds/${ticker}.json`, "utf8")) as CompanyFinancials;
const reported = (value: number, tag = "Tag"): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: 0, end: "2025-12-31" } }) as SourcedValue;
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } }) as SourcedValue;
const formulaOf = (value: SourcedValue | null): string => (value?.source.kind === "derived" ? value.source.formula : "");
const noBase: BasePeriod = { income: null, balance: null };
const M = 1e6;

describe("the reit rules", () => {
  it("read each line's own tag first, where a cited rule files its figure", () => {
    for (const rule of REIT_RULES) expect(rule.candidates[0]!.tag, rule.line).toBe(sectorTag(rule.line));
  });

  it("cover every reit line but the derived ones", () => {
    const read = new Set(REIT_RULES.map((rule) => rule.line));
    const derivedOnly = ["ffo", "affo"];
    for (const line of REIT_LINES) if (!derivedOnly.includes(line)) expect(read.has(line), line).toBe(true);
  });
});

describe("the reit derivations", () => {
  it("derive net operating income from rental revenue less property costs, unless the filing tags its own", () => {
    const lines = reitLines({ lines: { rentalRevenue: reported(100 * M), propertyOperatingCosts: reported(30 * M) }, base: noBase, derived, group: null });
    expect(lines.netOperatingIncome!.value).toBe(70 * M);
    expect(formulaOf(lines.netOperatingIncome)).toMatch(/Rental revenue 100m − property operating costs 30m/);
    const tagged = reitLines({ lines: { rentalRevenue: reported(100 * M), propertyOperatingCosts: reported(30 * M), netOperatingIncome: reported(75 * M) }, base: noBase, derived, group: null });
    expect(tagged.netOperatingIncome!.source.kind).toBe("reported");
  });

  it("take total revenue as rental revenue only where no rental line is tagged, and say so", () => {
    const lines = reitLines({ lines: {}, base: { income: { revenue: reported(500 * M, "Revenues") }, balance: null }, derived, group: null });
    expect(lines.rentalRevenue!.value).toBe(500 * M);
    expect(formulaOf(lines.rentalRevenue)).toMatch(/tags no rental revenue apart/);
  });

  it("derive net income to common from the REIT's net income less preferred dividends", () => {
    const lines = reitLines({ lines: { _netIncomeToParent: reported(200 * M), _preferredDividends: reported(10 * M) }, base: noBase, derived, group: null });
    expect(lines.netIncomeToCommon!.value).toBe(190 * M);
  });

  it("derive Nareit FFO with every part named, and AFFO as approximate with the sub-industry's capital expenditure share", () => {
    const lines = reitLines({
      lines: {
        netIncomeToCommon: reported(100 * M),
        realEstateDepreciation: reported(80 * M),
        gainsOnSale: reported(30 * M),
        impairments: reported(5 * M),
        netIncomeToUnits: reported(3 * M),
        rentalRevenue: reported(400 * M),
        propertyOperatingCosts: reported(100 * M),
        straightLineRent: reported(6 * M),
      },
      base: noBase,
      derived,
      group: "Office REITs",
    });
    expect(lines.ffo!.value).toBe(158 * M);
    expect(formulaOf(lines.ffo)).toMatch(/^Nareit FFO: net income to common 100m \+ real estate depreciation and amortization 80m − gains on sale 30m \+ impairments 5m/);
    // Office: 20% of net operating income (300m) is 60m of recurring capital expenditure.
    expect(lines.affo!.value).toBe(158 * M - 6 * M - 60 * M);
    expect(formulaOf(lines.affo)).toMatch(/^Approximate AFFO: .*not tagged: 20% of net operating income, the office default/);
  });

  it("use the filing's recurring capital expenditure where tagged", () => {
    const lines = reitLines({
      lines: { netIncomeToCommon: reported(100 * M), realEstateDepreciation: reported(80 * M), recurringCapex: reported(2 * M), netOperatingIncome: reported(300 * M) },
      base: noBase,
      derived,
      group: "Retail REITs",
    });
    expect(lines.affo!.value).toBe(178 * M);
    expect(formulaOf(lines.ffo)).toMatch(/gains on sale \(none tagged\)/);
  });

  it("give the units' share of income pro rata where the filing does not state it, and count units from the partnership share", () => {
    const lines = reitLines({
      lines: { netIncomeToCommon: reported(100 * M), operatingPartnershipUnits: reported(5 * M) },
      base: { income: null, balance: { sharesOutstanding: reported(100 * M) } },
      derived,
      group: null,
    });
    expect(lines.netIncomeToUnits!.value).toBeCloseTo(5 * M);
    expect(lines.sharesOutstanding!.value).toBe(100 * M);
    const owned = reitLines({ lines: { _unitsOwnership: reported(0.02) }, base: { income: null, balance: { sharesOutstanding: reported(98 * M) } }, derived, group: null });
    expect(owned.operatingPartnershipUnits!.value).toBeCloseTo(2 * M);
    expect(formulaOf(owned.operatingPartnershipUnits)).toMatch(/^Approximate/);
  });

  it("pick the recurring capital expenditure share by sub-industry", () => {
    expect(recurringCapexShare("Self-Storage REITs").share).toBe(0.05);
    expect(recurringCapexShare("Industrial REITs").share).toBe(0.08);
    expect(recurringCapexShare("Multi-Family Residential REITs").share).toBe(0.1);
    expect(recurringCapexShare("Data Center REITs")).toEqual({ share: 0.12, family: "other" });
  });
});

describe("the reits' cited rules", () => {
  const reits = new Set(UNIVERSE.entries.filter((entry) => companyKind(entry) === "reit").map((entry) => entry.ticker));

  it("are each for a REIT, cite a 10-K by accession, and supply a reit line or a base line", () => {
    for (const rule of REIT_SUPPLEMENTS) {
      expect(reits.has(rule.ticker), rule.ticker).toBe(true);
      expect(rule.why, `${rule.ticker} ${rule.line}`).toMatch(/10-K filed \d{4}-\d{2}-\d{2} \(\d{10}-\d{2}-\d{6}\)/);
      expect(rule.label.length).toBeGreaterThan(5);
      expect(rule.read.length).toBeGreaterThan(0);
    }
  });

  it("count units for every REIT listed with an operating partnership", () => {
    const counted = new Set(REIT_SUPPLEMENTS.filter((rule) => rule.line === "sector:operatingPartnershipUnits" || rule.line === "sector:_unitsOwnership").map((rule) => rule.ticker));
    for (const ticker of OPERATING_PARTNERSHIP_REITS) expect(counted.has(ticker), ticker).toBe(true);
  });
});

describe("the goldens", () => {
  it("PLD: derived Nareit FFO against the FFO its 10-K reports, the difference being the parts XBRL does not carry", () => {
    const pld = sectorOf(fixture("PLD").sector, "reit")!;
    const year = pld.annual.find((s) => s.fiscalYear === 2025)!;
    const filed = JSON.parse(readFileSync("tests/kinds/reit/fixtures/PLD-reported-ffo.json", "utf8")) as Record<string, number>;
    const ffo = year.ffo!.value / M;
    expect(ffo).toBeCloseTo(5340.3, 0);
    // Reported 5,680m. Ours leaves out PLD's share of its unconsolidated co-investment ventures' depreciation (551m,
    // reported only in MD&A) and the noncontrolling interests' share of the adjustments (−47m); it adds back all
    // depreciation and amortization (2,626.0m, of which 2,539m is real estate) and the units' share pro rata (77.8m).
    const explained = filed.unconsolidatedEntitiesShare! + filed.noncontrollingInterestAdjustments! - (year.realEstateDepreciation!.value / M - filed.realEstateDepreciation!) - year.netIncomeToUnits!.value / M;
    expect(filed.nareitFfo! - ffo).toBeCloseTo(explained, -1);
    expect(Math.abs(filed.nareitFfo! - ffo) / filed.nareitFfo!).toBeLessThan(0.07);
  });

  it("SPG: its tagged net operating income (4.9bn) is total revenue less property costs; on rental revenue alone it misses the fees and other income", () => {
    const spg = fixture("SPG");
    const year = sectorOf(spg.sector, "reit")!.annual.find((s) => s.fiscalYear === 2025)!;
    expect(year.netOperatingIncome!.value / M).toBeCloseTo(4914.7, 0);
    const revenue = spg.annual.incomeStatements.find((s) => s.fiscalYear === 2025)!.revenue!.value;
    const costs = year.propertyOperatingCosts!.value;
    expect(costs / M).toBeCloseTo(1450.1, 0);
    expect((revenue - costs) / M).toBeCloseTo(4914.5, 0);
    expect((year.rentalRevenue!.value - costs) / M).toBeCloseTo(4389.1, 0);
    expect(noiCheck(year, revenue)!.agrees).toBe(true);
  });
});

describe("the reit gates", () => {
  it("pass on the PLD and SPG fixtures", () => {
    for (const ticker of ["PLD", "SPG"]) {
      const gates = reitGates(fixture(ticker));
      for (const [name, gate] of Object.entries(gates)) expect(gate.pass, `${ticker} ${name}: ${gate.pass ? "" : gate.detail}`).toBe(true);
    }
  });

  it("fail a unit count that is the REIT's own holding, and a debt figure that is one loan", () => {
    const spg = fixture("SPG");
    const block = sectorOf(spg.sector, "reit")!;
    const year = block.annual.at(-1)!;
    const broken: CompanyFinancials = {
      ...spg,
      sector: { ...block, annual: [...block.annual.slice(0, -1), { ...year, operatingPartnershipUnits: reported(year.sharesOutstanding!.value) }] },
      annual: {
        ...spg.annual,
        balanceSheets: spg.annual.balanceSheets.map((sheet, i, all) => (i === all.length - 1 ? { ...sheet, totalDebt: reported(750 * M) } : sheet)),
      },
    };
    const gates = reitGates(broken);
    expect(gates.units!.pass).toBe(false);
    expect(gates.debt!.pass).toBe(false);
  });

  it("count units at the latest balance sheet where the year has none (a merger partner's history), against its shares", () => {
    const spg = fixture("SPG");
    const block = sectorOf(spg.sector, "reit")!;
    const year = block.annual.at(-1)!;
    const withLtm = (ltmUnits: number | null) =>
      reitGates({
        ...spg,
        sector: {
          ...block,
          annual: [...block.annual.slice(0, -1), { ...year, operatingPartnershipUnits: null }],
          ltm: { ...(block.ltm ?? year), sharesOutstanding: reported(700 * M), operatingPartnershipUnits: ltmUnits === null ? null : reported(ltmUnits) },
        },
      } as CompanyFinancials).units!;
    expect(withLtm(10 * M).pass).toBe(true);
    expect(withLtm(400 * M).pass).toBe(false);
    expect(withLtm(null).pass).toBe(false);
  });

  it("fail net operating income that agrees with neither basis", () => {
    const year = { netOperatingIncome: reported(500 * M), rentalRevenue: reported(900 * M), propertyOperatingCosts: reported(100 * M) } as never;
    expect(noiCheck(year, 1000 * M)!.agrees).toBe(false);
  });
});
