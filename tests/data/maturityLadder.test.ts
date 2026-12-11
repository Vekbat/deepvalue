import { describe, expect, it, vi } from "vitest";
import { buildCompanyFinancials, type CompanyFactsJson, type RawFact } from "@/data/mapping/build";
import type { LineRule } from "@/data/mapping/lineItems";
import type { SectorRead } from "@/data/mapping/sector";
import type { CompanyIdentity, SourcedValue } from "@/data/model";

// The REIT kind's mapping stands in for any kind that reads a maturity ladder: it reads the rules and keeps what it got.
const seen = vi.hoisted(() => ({ read: null as SectorRead | null, rules: [] as LineRule[] }));
vi.mock("@/data/mapping/sector/reit", () => ({
  reitSector: (context: { read: (rules: LineRule[]) => SectorRead }) => {
    seen.read = context.read(seen.rules);
    return undefined;
  },
}));

const P = "LongTermDebtMaturitiesRepaymentsOfPrincipal";
const LADDER: [string, string][] = [
  ["debtMaturingYear1", `${P}InNextTwelveMonths`],
  ["debtMaturingYear2", `${P}InYearTwo`],
  ["debtMaturingYear3", `${P}InYearThree`],
  ["debtMaturingYear4", `${P}InYearFour`],
  ["debtMaturingYear5", `${P}InYearFive`],
  ["debtMaturingAfter", `${P}AfterYearFive`],
];
seen.rules = [
  ...LADDER.map(([line, tag]): LineRule => ({ line, statement: "balance", unit: "USD", additive: false, candidates: [{ tag }] })),
  { line: "cashHeld", statement: "balance", unit: "USD", additive: false, candidates: [{ tag: "CashAndCashEquivalentsAtCarryingValue" }] },
];

const identity: CompanyIdentity = { ticker: "PLD", cik: "0001045609", name: "Test", sic: "6798", sicDescription: null, exchange: "NYSE", fiscalYearEnd: "1231" };
const K = ["0000000001-26-000001", "10-K", "2026-02-13"] as const;
const Q = ["0000000001-26-000013", "10-Q", "2026-10-28"] as const;
const row = (start: string | undefined, end: string, val: number, accn: string, form: string, filed: string): RawFact => ({ ...(start ? { start } : {}), end, val, accn, form, filed });
const usd = (rows: RawFact[]) => ({ units: { USD: rows } });

/** A REIT's facts: the 10-K's ladder at 2025-12-31 (years 2026 to 2030 and after) and the 10-Q's to 2026-09-30, by the years given. */
function company(tenK: number[], tenQ: (number | null)[], remainder?: number): CompanyFactsJson {
  const ladder: Record<string, { units: { USD: RawFact[] } }> = {};
  LADDER.forEach(([, tag], i) => {
    const rows: RawFact[] = [];
    if (tenK[i] !== undefined) rows.push(row(undefined, "2025-12-31", tenK[i]!, ...K));
    if (tenQ[i] !== undefined && tenQ[i] !== null) rows.push(row(undefined, "2026-09-30", tenQ[i]!, ...Q));
    if (rows.length) ladder[tag] = usd(rows);
  });
  if (remainder !== undefined) ladder[`${P}RemainderOfFiscalYear`] = usd([row(undefined, "2026-09-30", remainder, ...Q)]);
  return {
    facts: {
      "us-gaap": {
        Revenues: usd([row("2025-01-01", "2025-12-31", 400, ...K), row("2026-01-01", "2026-09-30", 330, ...Q), row("2025-01-01", "2025-09-30", 290, ...Q)]),
        NetIncomeLoss: usd([row("2025-01-01", "2025-12-31", 40, ...K), row("2026-01-01", "2026-09-30", 33, ...Q), row("2025-01-01", "2025-09-30", 29, ...Q)]),
        Assets: usd([row(undefined, "2025-12-31", 1000, ...K), row(undefined, "2026-09-30", 1100, ...Q)]),
        LiabilitiesAndStockholdersEquity: usd([row(undefined, "2025-12-31", 1000, ...K), row(undefined, "2026-09-30", 1100, ...Q)]),
        CashAndCashEquivalentsAtCarryingValue: usd([row(undefined, "2025-12-31", 50, ...K), row(undefined, "2026-09-30", 60, ...Q)]),
        ...ladder,
      },
    },
  };
}

function ltmLadder(facts: CompanyFactsJson): { lines: Record<string, SourcedValue | null>; accession: (value: SourcedValue | null) => string | null } {
  seen.read = null;
  const built = buildCompanyFinancials({ identity, facts, retrievedAt: "2026-12-11T00:00:00.000Z", kind: "reit" });
  const ltm = seen.read!.ltm!;
  expect(ltm.header).toMatchObject({ date: "2026-09-30", period: "LTM" });
  const accession = (value: SourcedValue | null): string | null => (value?.source.kind === "reported" ? built.filings[value.source.filing]!.accession : null);
  return { lines: ltm.lines, accession };
}

const ladderLines = LADDER.map(([line]) => line);

describe("the last twelve months' debt maturity ladder", () => {
  it("is the 10-K's whole when the 10-Q states fewer of its years (Prologis: years one to four only), never the two spliced", () => {
    const { lines, accession } = ltmLadder(company([1914.5, 2087.2, 2708.1, 3430.2, 2883.2, 22554.8], [2045.7, 2728.0, 3391.5, 3069.3]));
    expect(ladderLines.map((line) => lines[line]?.value)).toEqual([1914.5, 2087.2, 2708.1, 3430.2, 2883.2, 22554.8]);
    for (const line of ladderLines) {
      expect(lines[line]?.source).toMatchObject({ kind: "reported", end: "2025-12-31" });
      expect(accession(lines[line]!)).toBe(K[0]);
    }
    // A line that is not on the ladder is still the quarter's.
    expect(lines.cashHeld).toMatchObject({ value: 60, source: { end: "2026-09-30" } });
  });

  it("is the 10-Q's whole when it states the whole ladder", () => {
    const { lines, accession } = ltmLadder(company([1, 2, 3, 4, 5, 6], [11, 12, 13, 14, 15, 16]));
    expect(ladderLines.map((line) => lines[line]?.value)).toEqual([11, 12, 13, 14, 15, 16]);
    expect(ladderLines.every((line) => accession(lines[line]!) === Q[0])).toBe(true);
  });

  it("is not a 10-Q's laid out by calendar year after a remainder-of-year line the lines cannot hold (it would be left out)", () => {
    const { lines, accession } = ltmLadder(company([1, 2, 3, 4, 5, 6], [11, 12, 13, 14, 15, 16], 1190.5));
    expect(ladderLines.map((line) => lines[line]?.value)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ladderLines.every((line) => accession(lines[line]!) === K[0])).toBe(true);
  });

  it("is still the 10-Q's when its remainder-of-year line is zero (nothing is left out)", () => {
    const { lines, accession } = ltmLadder(company([1, 2, 3, 4, 5, 6], [11, 12, 13, 14, 15, 16], 0));
    expect(ladderLines.map((line) => lines[line]?.value)).toEqual([11, 12, 13, 14, 15, 16]);
    expect(accession(lines.debtMaturingAfter!)).toBe(Q[0]);
  });

  it("is the latest filing's when both state as many years, and leaves a year that filing does not state empty", () => {
    const { lines, accession } = ltmLadder(company([1, 2, 3, 4], [11, 12, 13, 14]));
    expect(ladderLines.map((line) => lines[line]?.value ?? null)).toEqual([11, 12, 13, 14, null, null]);
    expect(accession(lines.debtMaturingYear1!)).toBe(Q[0]);
  });

  it("is empty when no filing since the annual report states it", () => {
    const { lines } = ltmLadder(company([], []));
    expect(ladderLines.every((line) => lines[line] === null)).toBe(true);
  });
});
