// The release journeys (scripts/check) must run on any valid register: each picks a published subject with the data its
// steps need, and fails only when none exists. The registers are fixtures (tests/fixtures/registers, every accession and
// value invented); the rows are this build's models published through each register exactly as the build publishes them.
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import saved from "@/data/universe/pending-filings.json";
import { filingHold, publishedRow, type FilingRegister } from "@/data/universe/filingHolds";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import populated from "../fixtures/populated-register.json";
import outsidePeer from "../fixtures/registers/outside-peer.json";
import airProductsDisney from "../fixtures/registers/air-products-disney.json";
import appleVisaQualcomm from "../fixtures/registers/apple-visa-qualcomm.json";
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
  checkHeld: (register: FilingRegister, rows: Rows, date: string) => string[];
};

async function release(register: FilingRegister) {
  const { rows, date } = await modelSnapshot();
  return { rows: rows.map(row => publishedRow(row, filingHold(row.ticker, register))), date: date! };
}

// What each journey runs on: the Terminal's lead, the acceptance flows' subject, touch editing and saved cases, bank
// editing and desktop DCF editing.
const cases: [string, unknown, string[]][] = [
  ["an empty register", { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] }, ["APD", "DIS", "AAPL", "JPM", "AAPL"]],
  ["the populated fixture", populated, ["DIS", "DIS", "AAPL", "BAC", "AAPL"]],
  ["an outside peer alone (ACHC)", outsidePeer, ["APD", "DIS", "AAPL", "JPM", "AAPL"]],
  ["Air Products and Disney", airProductsDisney, ["TRMB", "TRMB", "AAPL", "JPM", "AAPL"]],
  ["Apple, Visa and Qualcomm", appleVisaQualcomm, ["APD", "DIS", "MU", "JPM", "DIS"]],
  ["eleven issuers with Apple", eleven, ["DIS", "DIS", "V", "BAC", "DIS"]],
];

async function pick(input: unknown) {
  const register = PendingFilings.parse(input) as FilingRegister;
  const { rows, date } = await release(register);
  expect(checkHeld(register, rows, date)).toEqual([]);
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
    expect(await pick(input)).toEqual(expected);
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
    expect(checkHeld(register, rows, "2026-12-18")).toEqual(["ACHC: outside peer is not quoted at 2026-12-18"]);
    // A member must be masked and cite its first filing.
    const apd = PendingFilings.parse(airProductsDisney) as FilingRegister;
    const unmasked = (await release({ ...apd, issuers: [] })).rows;
    expect(checkHeld(apd, unmasked, date)).toEqual(expect.arrayContaining(["APD: row is not masked", "DIS: row is not masked"]));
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
