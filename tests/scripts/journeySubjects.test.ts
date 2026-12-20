// The release journeys (scripts/check) must run on any valid register: each picks a published subject with the data its
// steps need, and fails only when none exists. The registers are fixtures (tests/fixtures/registers, every accession and
// value invented); the rows are this build's models published through each register exactly as the build publishes them.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import saved from "@/data/universe/pending-filings.json";
import savedStore from "@/data/universe/carried.json";
import { carriedRow, type CarriedStore } from "@/data/universe/carried";
import { filingHold, publishedRow, type FilingRegister } from "@/data/universe/filingHolds";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import populated from "../fixtures/populated-register.json";
import outsidePeer from "../fixtures/registers/outside-peer.json";
import airProductsDisney from "../fixtures/registers/air-products-disney.json";
import appleVisaQualcomm from "../fixtures/registers/apple-visa-qualcomm.json";
import appleMicronQualcommVisa from "../fixtures/registers/apple-micron-qualcomm-visa.json";
import eleven from "../fixtures/registers/eleven.json";
import { modelSnapshot } from "../helpers/modelData";
import type { Snapshot } from "@/terminal/data";

vi.mock("server-only", () => ({}));
const require = createRequire(import.meta.url);
type Rows = Snapshot["rows"];
type Subjects = {
  held: Set<string>; ROLLING: string[]; peerSubject: (preferred: string) => { ticker: string };
  touch: () => string; bank: () => string; dcf: () => string;
};
const { journeySubjects, checkHeld } = require("../../scripts/check/journeySubjects.cjs") as {
  journeySubjects: (register: FilingRegister, rows: Rows) => Subjects;
  checkHeld: (register: FilingRegister, rows: Rows, date: string, store?: CarriedStore) => string[];
};

// A carried issuer publishes the row its last good release published (carriedRow), as the build does; only the saved
// register carries one, from the saved store.
async function release(register: FilingRegister) {
  const { rows, date } = await modelSnapshot();
  const store = savedStore as unknown as CarriedStore;
  return { rows: await Promise.all(rows.map(async row => {
    const hold = filingHold(row.ticker, register);
    return (await carriedRow<typeof row>(hold, store)) ?? publishedRow(row, hold);
  })), date: date! };
}

/**
 * Touch editing's subject, by its rule: Apple, Visa or Qualcomm, the first the register does not hold, else the largest
 * other published operating issuer by market cap; in either case one in US dollars whose latest twelve months are its
 * latest fiscal year (its last report a 10-K) and whose model has a DCF. Which issuers qualify moves with each release's
 * reports and closes: with all three held it was Micron on Dec 11, then Broadcom once its FY2026 10-K was read on Dec 18,
 * and Disney on Dec 11 with Micron held too. So the cases below read it from the release, not a week's answer.
 */
function touchSubject(register: FilingRegister, rows: Rows): string {
  const held = new Set(register.issuers.map(i => i.ticker));
  const fiscalYear = (ticker: string) => {
    const { financials } = JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8"));
    return financials.currency === "USD" && financials.annual.incomeStatements.at(-1)?.date === financials.ltm?.incomeStatement?.date;
  };
  const eligible = rows.filter(r => r.kind === "operating" && !held.has(r.ticker) && r.value !== null && r.state !== "lens" &&
    (r.valuation?.dcf ?? null) !== null && fiscalYear(r.ticker));
  const preferred = ["AAPL", "V", "QCOM"].find(t => eligible.some(r => r.ticker === t));
  const largest = eligible.toSorted((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0))[0]?.ticker;
  if (!preferred && !largest) throw new Error("No issuer can carry touch editing in this release");
  return preferred ?? largest!;
}
const TOUCH = "touch editing's subject";

// What each journey runs on: the Terminal's lead, the acceptance flows' subject, touch editing and saved cases, bank
// editing and desktop DCF editing.
const cases: [string, unknown, string[]][] = [
  ["an empty register", { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] }, ["APD", "DIS", TOUCH, "JPM", "AAPL"]],
  ["the populated fixture", populated, ["DIS", "DIS", TOUCH, "BAC", "AAPL"]],
  ["an outside peer alone (ACHC)", outsidePeer, ["APD", "DIS", TOUCH, "JPM", "AAPL"]],
  ["Air Products and Disney", airProductsDisney, ["TRMB", "TRMB", TOUCH, "JPM", "AAPL"]],
  ["Apple, Visa and Qualcomm", appleVisaQualcomm, ["APD", "DIS", TOUCH, "JPM", "DIS"]],
  ["Apple, Micron, Qualcomm and Visa", appleMicronQualcommVisa, ["APD", "DIS", TOUCH, "JPM", "DIS"]],
  ["eleven issuers with Apple", eleven, ["DIS", "DIS", TOUCH, "BAC", "DIS"]],
];

async function pick(input: unknown, expected?: string[]) {
  const register = PendingFilings.parse(input) as FilingRegister;
  const { rows, date } = await release(register);
  expected?.splice(expected.indexOf(TOUCH), 1, touchSubject(register, rows));
  expect(checkHeld(register, rows, date, savedStore as unknown as CarriedStore)).toEqual([]);
  const subjects = journeySubjects(register, rows);
  const picked = [subjects.peerSubject("APD").ticker, subjects.peerSubject("DIS").ticker, subjects.touch(),
    subjects.bank(), subjects.dcf()];
  for (const ticker of picked) {
    expect(subjects.held.has(ticker), ticker).toBe(false);
    expect(rows.find(row => row.ticker === ticker)?.value, ticker).not.toBeNull();
  }
  return picked;
}

describe("release journey subjects", () => {
  it.each(cases)("run on %s", { timeout: 120_000 }, async (_, input, expected) => {
    const want = [...expected];
    expect(await pick(input, want)).toEqual(want);
  });

  // Whatever the saved register holds (the release on disk, which a weekly run rewrites), every journey has a subject.
  it("run on the saved register", { timeout: 120_000 }, async () => {
    expect(await pick(saved)).toHaveLength(5);
  });

  it("checks an outside peer as a saved peer at the close, never as a Terminal row", { timeout: 120_000 }, async () => {
    const register = PendingFilings.parse(outsidePeer) as FilingRegister;
    const { rows, date } = await release(register);
    expect(rows.some(row => row.ticker === "ACHC")).toBe(false);
    // As if a build published a row for it, or its saved quote were stale.
    const row = { ...rows[0], ticker: "ACHC" };
    expect(checkHeld(register, [...rows, row], date)).toEqual(["ACHC: an outside peer has a Terminal row"]);
    // The following week's close, from the saved one, so the check survives each Friday's data.
    const stale = new Date(Date.parse(date + "T00:00:00Z") + 7 * 86_400_000).toISOString().slice(0, 10);
    expect(checkHeld(register, rows, stale)).toEqual(["ACHC: outside peer is not quoted at " + stale]);
    // A member must be masked and cite its first filing.
    const apd = PendingFilings.parse(airProductsDisney) as FilingRegister;
    const unmasked = (await release({ ...apd, issuers: [] })).rows;
    expect(checkHeld(apd, unmasked, date)).toEqual(expect.arrayContaining(["APD: row is not masked", "DIS: row is not masked"]));
  });

  it("never picks an issuer the release publishes no value for", { timeout: 120_000 }, async () => {
    const register = PendingFilings.parse(appleMicronQualcommVisa) as FilingRegister;
    const { rows } = await release(register);
    const subjects = journeySubjects(register, rows);
    // Regression: with Apple, Micron, Qualcomm and Visa held, touch editing fell to Costco, which this release
    // publishes no value for (excluded after its December special dividend).
    const costco = rows.find(row => row.ticker === "COST")!;
    expect([costco.kind, costco.value, subjects.held.has("COST")]).toEqual(["operating", null, false]);
    const touch = subjects.touch();
    expect(touch).not.toBe("COST");
    const row = rows.find(r => r.ticker === touch)!;
    expect([row.kind, row.value !== null, row.valuation?.dcf != null, row.state !== "lens"]).toEqual(["operating", true, true, true]);
    // Any issuer without a value fails every journey's test, whatever it would otherwise qualify for.
    const unvalued = rows.map(r => (r.ticker === touch || r.ticker === "JPM" || r.ticker === "DIS" || r.ticker === "APD")
      ? { ...r, value: null } : r);
    const fallback = journeySubjects(register, unvalued);
    for (const ticker of [fallback.touch(), fallback.bank(), fallback.dcf(), fallback.peerSubject("APD").ticker])
      expect(unvalued.find(r => r.ticker === ticker)!.value, ticker).not.toBeNull();
  });

  it("fails only when no published issuer can carry a journey", { timeout: 120_000 }, async () => {
    const register = PendingFilings.parse(airProductsDisney) as FilingRegister;
    const { rows } = await release(register);
    const every = (tickers: readonly string[]) =>
      ({ ...register, issuers: tickers.map(ticker => ({ ticker, held: null, events: [] })) }) as unknown as FilingRegister;
    const subjects = journeySubjects(register, rows);
    expect(() => journeySubjects(every(subjects.ROLLING), rows).peerSubject("APD")).toThrow(/No published issuer can carry the Terminal peer test/);
    const banks = rows.filter(row => row.kind === "bank").map(row => row.ticker);
    expect(() => journeySubjects(every(banks), rows).bank()).toThrow(/No published issuer can carry the bank editing journey/);
    expect(journeySubjects(every(banks.slice(0, -1)), rows).bank()).toBe(banks.at(-1));
  });
});
