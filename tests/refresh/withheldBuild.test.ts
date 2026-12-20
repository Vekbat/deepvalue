// Run the release entry points on an isolated copy. The generated files never reach
// the source tree (CI runs the tests before prebuild).
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import { PRICED } from "@/data/universe/filingHolds";
import type { Snapshot } from "@/terminal/data";
import { DEC8, DEC8_RATE, RELEASE } from "../helpers/carriedFixture";

const cwd = mkdtempSync(join(tmpdir(), "withheld-build-"));
const read = (path: string) => JSON.parse(readFileSync(join(cwd, path), "utf8"));
const write = (path: string, value: unknown) => writeFileSync(join(cwd, path), JSON.stringify(value));
const run = (...args: string[]) => execFileSync(process.execPath, args, {
  cwd, encoding: "utf8", env: { ...process.env, DATA_MODE: "demo" }, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore","pipe","pipe"],
});
const script = (...args: string[]) => run("--conditions=react-server", "--import", "tsx", ...args);
const pending = "src/data/universe/pending-filings.json";
const carried = "src/data/universe/carried.json";
const peers = "src/data/reference/kind-peer-figures.json";

beforeAll(() => {
  for (const path of ["src", "scripts", "tests", "public/excel", "package.json", "package-lock.json", "tsconfig.json"])
    cpSync(path, join(cwd, path), { recursive: true });
  symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");
  const register = read(pending);
  const members = read("src/data/universe/manifest.json").entries;
  const subjects = ["APD", "CF", "JPM", "SYY"];
  // The four carried with no values to keep. Any other issuer the committed release carries stays carried, with the values
  // its store keeps and its carried peer entry, which the files built from the peers read (the Dec 18 release carried
  // five; DE's industrial multiple in lens-figures.json is its carried one). Whatever else the register held is dropped.
  register.issuers = [...register.issuers.filter((i: { ticker: string; carry?: unknown }) => i.carry && !subjects.includes(i.ticker)),
    ...subjects.map(ticker => ({
      ticker, held: { asOf: DEC8, price: null, value: null, method: null, gap: null }, events: [],
      carry: { since: RELEASE, from: null, observed: DEC8, reasons: [{ kind: "identity", symbol: ticker,
        cik: members.find((m: {ticker: string}) => m.ticker === ticker).cik, listed: [], filing: null }] },
    }))].sort((a, b) => a.ticker.localeCompare(b.ticker));
  write(pending, register);
  const store = read(carried);
  for (const ticker of subjects) delete store.issuers[ticker];
  write(carried, { ...store, asOf: RELEASE });
  // Neither peer file lists the four as carried peers, as peer-multiples.ts writes them from this register.
  for (const path of ["src/data/reference/peer-multiples.json", peers]) {
    const file = read(path);
    for (const ticker of subjects) delete file.carried?.[ticker];
    if (file.carried && !Object.keys(file.carried).length) delete file.carried;
    write(path, file);
  }
}, 60_000);
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

it("builds and independently checks a release with no close for operating and specialist carries", () => {
  script("scripts/buildTerminal.ts");
  const screen: Snapshot = read(".generated/terminal.json");
  for (const ticker of ["APD", "CF", "JPM", "SYY"]) {
    const row = screen.rows.find(r => r.ticker === ticker)!;
    for (const field of PRICED) expect(row[field], ticker + " " + field).toBeNull();
  }
  run("-e", `
    const e = require("./scripts/check/terminalExpected.cjs");
    require("node:assert/strict").deepEqual([e.apd.price, e.exposure, e.prices[1]], [null, null, "—"]);
  `);
}, 120_000);

it("keeps withheld prices out of operating and specialist memo evidence", () => {
  const output = script("scripts/briefs.ts", "--evidence").trim().split("\n");
  for (const ticker of ["SYY", "JPM"]) {
    const memo = JSON.parse(output.find(line => line.includes('"ticker":"' + ticker + '"'))!);
    expect(memo.close).toBeNull();
    const prices = memo.facts.filter((f: {label: string}) => f.label.startsWith("Share price"));
    expect(prices).toEqual(ticker === "JPM" ? [] : [{ label: "Share price", value: "None available, so no method is compared with the market." }]);
  }
}, 180_000);

it("uses published MET for today's APO and freezes the prior parts peer figures across benchmark changes", () => {
  const register = read(pending);
  const store = read(carried);
  const original = read(peers).companies;
  const add = (ticker: string, multiplier: number) => {
    const saved = read("src/data/demo/" + ticker + ".json");
    saved.quote.asOf = DEC8;
    saved.quote.price *= multiplier;
    const company = JSON.stringify(saved);
    const row = { ticker, price: saved.quote.price };
    store.issuers[ticker] = { company, row, riskFree: DEC8_RATE, ...(ticker === "MET" ? {} : { partsFigures: original[ticker].figures }) };
    register.issuers = register.issuers.filter((i: { ticker: string }) => i.ticker !== ticker);
    register.issuers.push({ ticker, events: [], carry: { since: RELEASE, from: { asOf: DEC8, snapshot: sha(company), row: digest(row) },
      reasons: [{ kind: "identity", symbol: ticker, cik: saved.financials.identity.cik, listed: [], filing: null }] } });
    register.issuers.sort((a: { ticker: string }, b: { ticker: string }) => a.ticker.localeCompare(b.ticker));
    write(pending, register);
    write(carried, store);
  };
  // Move MET through the middle pair of the other four. A fixed multiplier can
  // leave the median unchanged and fail to detect use of MET's current price.
  const before = read(peers);
  const others = ["AFL", "GL", "PFG", "PRU"].map(t => {
    const peer = before.carried?.[t] ?? original[t];
    return peer.figures.priceToBookExAoci as number;
  }).sort((a, b) => a - b);
  const met = original.MET.figures.priceToBookExAoci;
  const middle = (values: number[]) => values.sort((a, b) => a - b)[2];
  const current = middle([...others, met]);
  const multiplier = current > others[1] ? others[1] / (2 * met) : 2 * others[2] / met;
  const expected = middle([...others, met * multiplier]);
  expect(expected).not.toBeCloseTo(current, 9);
  add("MET", multiplier);
  script("scripts/universe/peer-multiples.ts");
  const rebuilt = read(peers);
  expect(rebuilt.carried.MET.figures.priceToBookExAoci).toBeCloseTo(met * multiplier, 9);
  expect(rebuilt.companies.APO.figures.ownedInsurerMultiple).toBeCloseTo(expected, 9);
  add("APO", 1);
  add("KKR", 1);
  script("scripts/universe/peer-multiples.ts");
  for (const ticker of ["APO", "KKR"]) expect(read(peers).carried[ticker].figures).toEqual(original[ticker].figures);
}, 120_000);
