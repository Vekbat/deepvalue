import { describe, expect, it } from "vitest";
import { isLadderFact, ladderOfFiling, readMaturityLadder, type LadderFiling } from "@/data/mapping/ladder";
import type { SourcedValue } from "@/data/model";
import type { InstanceFact } from "@/data/providers/edgar/instance";

const P = "us-gaap:LongTermDebtMaturitiesRepaymentsOfPrincipal";
const m = (value: number): number => Math.round(value * 1e6);
const at = (end: string) => (concept: string, value: number, dimensions: Record<string, string> = {}): InstanceFact => ({ concept, value: m(value), unit: "USD", end, decimals: "-5", dimensions });
const filing = (accession: string, form: string, filed: string, facts: InstanceFact[]): LadderFiling => ({ accession, form, filed, facts });
const none = { fiscalYearEnd: "1231", totalDebtAt: (): SourcedValue | null => null };
const labels = (ladder: ReturnType<typeof ladderOfFiling>) => ladder!.rungs.map((rung) => `${rung.label} ${(rung.value.value / 1e6).toFixed(1)}`);

const q = at("2026-09-30");
const k = at("2025-12-31");
/** Prologis's 10-Q to 2026-09-30 (0001193125-26-436160): by calendar year after the rest of 2026; its own tag for after year four. */
const PLD_Q = filing("0001193125-26-436160", "10-Q", "2026-10-28", [
  q(`${P}RemainderOfFiscalYear`, 1190.5),
  q(`${P}InNextTwelveMonths`, 2045.7),
  q(`${P}InYearTwo`, 2728.0),
  q(`${P}InYearThree`, 3391.5),
  q(`${P}InYearFour`, 3069.3),
  q("pld:LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFour", 24925.5),
  q("us-gaap:DebtInstrumentCarryingAmount", 37350.5),
  q("us-gaap:LongTermDebt", 36832.5),
  q(`${P}InNextTwelveMonths`, 400, { "us-gaap:LongtermDebtTypeAxis": "pld:CreditFacilitiesAndCommercialPaperMember" }),
]);
/** Its FY2025 10-K (0001193125-26-051453). */
const PLD_K = filing("0001193125-26-051453", "10-K", "2026-02-13", [
  k(`${P}InNextTwelveMonths`, 1914.5),
  k(`${P}InYearTwo`, 2087.2),
  k(`${P}InYearThree`, 2708.1),
  k(`${P}InYearFour`, 3430.2),
  k(`${P}InYearFive`, 2883.2),
  k(`${P}AfterYearFive`, 22554.8),
  k("us-gaap:DebtInstrumentCarryingAmount", 35578.0),
]);

describe("a filing's debt maturity ladder", () => {
  it("keeps a 10-Q's rest of the year and labels its rungs by calendar year (Prologis: no 2030 twice, the rest of 2026 kept)", () => {
    const ladder = ladderOfFiling(PLD_Q, 7, none)!;
    expect(labels(ladder)).toEqual(["Rest of 2026 1190.5", "2027 2045.7", "2028 2728.0", "2029 3391.5", "2030 3069.3", "After 2030 24925.5"]);
    expect(ladder.rungs[0]).toMatchObject({ kind: "remainder", from: "2026-10-01", to: "2026-12-31" });
    expect(ladder.rungs.at(-1)).toMatchObject({ kind: "after", from: "2031-01-01", to: null });
    expect(ladder.rungs.at(-1)!.value.source).toEqual({ kind: "reported", taxonomy: "filing", tag: "pld:LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFour", filing: 7, end: "2026-09-30" });
    expect(ladder.rungs[1]!.value.source).toMatchObject({ taxonomy: "us-gaap", tag: "LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths" });
    expect(ladder.total.value).toBe(m(37350.5));
    expect(ladder).toMatchObject({ date: "2026-09-30", form: "10-Q", complete: true });
    expect(ladder.note).toBe("The rungs sum to 37,350.5m, within 10% of DebtInstrumentCarryingAmount in the same filing at 2026-09-30 (37,350.5m).");
  });

  it("labels a 10-K's years from its year end", () => {
    expect(labels(ladderOfFiling(PLD_K, 6, none))).toEqual(["2026 1914.5", "2027 2087.2", "2028 2708.1", "2029 3430.2", "2030 2883.2", "After 2030 22554.8"]);
  });

  it("counts a 10-Q's years from the first it states when it has no 'next twelve months' (Crown Castle calls 2027 its year two)", () => {
    const cci = filing("0001051470-26-000090", "10-Q", "2026-11-04", [
      q(`${P}RemainderOfFiscalYear`, 111),
      q(`${P}InYearTwo`, 2238),
      q(`${P}InYearThree`, 2590),
      q(`${P}InYearFour`, 2362),
      q(`${P}InYearFive`, 734),
      q(`${P}AfterYearFive`, 9869),
      q("us-gaap:DebtInstrumentCarryingAmount", 17904),
    ]);
    const ladder = ladderOfFiling(cci, 9, none)!;
    expect(labels(ladder)).toEqual(["Rest of 2026 111.0", "2027 2238.0", "2028 2590.0", "2029 2362.0", "2030 734.0", "After 2030 9869.0"]);
    expect(ladder.complete).toBe(true);
  });

  it("reads a company's own tags for years past five (UDR's 'RepaymentOfPrinciple') and a rolling 10-Q's twelve-month rungs", () => {
    const udr = filing("0000074208-26-000013", "10-K", "2026-02-17", [
      k(`${P}InNextTwelveMonths`, 801.7),
      k(`${P}InYearTwo`, 333.3),
      k(`${P}InYearThree`, 466.5),
      k(`${P}InYearFour`, 965.8),
      k(`${P}InYearFive`, 830.6),
      k("udr:LongTermDebtMaturitiesRepaymentOfPrincipleInYearSix", 760.9),
      k("udr:LongTermDebtMaturitiesRepaymentOfPrincipleInYearSeven", 427),
      k("udr:LongTermDebtMaturitiesRepaymentOfPrincipleInYearEight", 650),
      k("udr:LongTermDebtMaturitiesRepaymentOfPrincipleInYearNine", 600),
      k("us-gaap:DebtInstrumentCarryingAmount", 5835.9),
    ]);
    const ladder = ladderOfFiling(udr, 3, none)!;
    expect(ladder.rungs.map((rung) => rung.label)).toEqual(["2026", "2027", "2028", "2029", "2030", "2031", "2032", "2033", "2034"]);
    expect(ladder.complete).toBe(true);
    const rolling = filing("x", "10-Q", "2026-11-06", [q(`${P}InNextTwelveMonths`, 499.2), q(`${P}InYearTwo`, 521.4), q(`${P}AfterYearFive`, 1292.2)]);
    expect(ladderOfFiling(rolling, 0, none)!.rungs.map((rung) => rung.label)).toEqual(["Twelve months to 2027-09-30", "Twelve months to 2028-09-30", "After 2031-09-30"]);
  });

  it("says a ladder is incomplete when its rungs are not within 10% of the debt the filing states (Mid-America: 1.5bn of 5.8bn)", () => {
    const maa = filing("0001193125-26-437813", "10-Q", "2026-10-29", [q(`${P}InNextTwelveMonths`, 1500), q("us-gaap:SecuredDebt", 360.5), q("us-gaap:UnsecuredDebt", 5478.8)]);
    const debt: SourcedValue = { value: m(5839.3), source: { kind: "reported", taxonomy: "us-gaap", tag: "NotesPayable", filing: 9, end: "2026-09-30" } };
    const ladder = ladderOfFiling(maa, 9, { fiscalYearEnd: "1231", totalDebtAt: (date) => (date === "2026-09-30" ? debt : null) })!;
    expect(ladder.complete).toBe(false);
    expect(ladder.against).toBe(debt);
    expect(ladder.note).toBe(
      "The rungs sum to 1,500.0m, 26% of total debt on the balance sheet at 2026-09-30 (5,839.3m): the filing's ladder is incomplete, so each rung's share of the total is not shown.",
    );
    const unchecked = ladderOfFiling(filing("y", "10-Q", "2026-10-29", [q(`${P}InNextTwelveMonths`, 1500)]), 0, none)!;
    expect(unchecked.complete).toBe(false);
    expect(unchecked.note).toContain("the filing states no debt at 2026-09-30 to check them against");
  });

  it("is null for a filing that states its ladder only by debt type (dimensions)", () => {
    expect(ladderOfFiling(filing("z", "10-Q", "2026-10-29", [q(`${P}InNextTwelveMonths`, 5, { "us-gaap:LongtermDebtTypeAxis": "us-gaap:SecuredDebtMember" })]), 0, none)).toBeNull();
  });

  it("keeps the facts it reads and no others", () => {
    expect(isLadderFact(q("pld:LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFour", 1))).toBe(true);
    expect(isLadderFact(q("us-gaap:DebtInstrumentCarryingAmount", 1))).toBe(true);
    expect(isLadderFact(q("us-gaap:Revenues", 1))).toBe(false);
    expect(isLadderFact(q(`${P}InYearTwo`, 1, { "us-gaap:LongtermDebtTypeAxis": "x" }))).toBe(false);
  });
});

describe("the ladder shown", () => {
  const numbers: string[] = [];
  const options = { ...none, filingNumber: (f: LadderFiling) => (numbers.push(f.accession), 40 + numbers.length) };

  it("is the latest whole one, every rung from that filing (Prologis's 10-Q, not its 10-K)", () => {
    const ladder = readMaturityLadder([PLD_K, PLD_Q], options)!;
    expect(ladder.date).toBe("2026-09-30");
    expect(numbers.at(-1)).toBe(PLD_Q.accession);
    expect(ladder.rungs.every((rung) => rung.value.source.kind === "reported" && rung.value.source.filing === ladder.filing && rung.value.source.end === "2026-09-30")).toBe(true);
  });

  it("is an earlier whole one rather than a later partial one, and the latest partial one when none is whole", () => {
    const partial = filing("p", "10-Q", "2026-10-29", [q(`${P}InNextTwelveMonths`, 1500), q("us-gaap:DebtInstrumentCarryingAmount", 35000)]);
    expect(readMaturityLadder([PLD_K, partial], options)!.date).toBe("2025-12-31");
    const partialK = filing("pk", "10-K", "2026-02-13", [k(`${P}InNextTwelveMonths`, 900), k("us-gaap:DebtInstrumentCarryingAmount", 35000)]);
    const shown = readMaturityLadder([partialK, partial], options)!;
    expect(shown).toMatchObject({ date: "2026-09-30", complete: false });
    expect(readMaturityLadder([], options)).toBeNull();
  });
});
