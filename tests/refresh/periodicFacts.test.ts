import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { FactReview, periodicFacts, type PeriodicTarget } from "../../scripts/refresh/periodicFacts";

const session = "2026-11-27"; // Early close, 13:00 Eastern.
const target: PeriodicTarget = {
  cik: "0000000123", accession: "0000000456-26-000001", form: "10-Q",
  period: "2026-09-30", filed: session, accepted: session + "T13:00:00-05:00",
};
const row = { accn: target.accession, form: target.form, end: target.period, filed: session, val: 234567891 };
const claims = "LiabilitiesAndStockholdersEquity";
const encode = (input: unknown) => Buffer.from(JSON.stringify(input));
const usd = (...rows: unknown[]) => ({ units: { USD: rows } });
const facts = (gaap: unknown, cik: unknown = 123) => encode({
  cik, entityName: "private text", facts: { "us-gaap": gaap, other: { Assets: usd(row), [claims]: usd(row) } },
});
const pair = { Assets: usd(row), [claims]: usd(row) };

it("compares the current accession only, counts matching duplicates and emits no source values", () => {
  const bytes = facts({ ...pair, Unreviewed: usd(row), Assets: usd(
    { ...row, accn: "0000000456-26-000002", form: "10-Q/A", val: 7 },
    { ...row, end: "2025-12-31", val: 8 }, row, row,
  ) });
  expect(periodicFacts(bytes, target, session)).toEqual({
    ...target, accepted: session + "T18:00:00.000Z", digest: createHash("sha256").update(bytes).digest("hex"),
    balance: "tied", evidence: 3, tags: ["Assets", claims],
  });
});

it("separates a one-dollar discrepancy from missing lines and never supplies a zero", () => {
  expect(periodicFacts(facts({ ...pair, Assets: usd({ ...row, val: row.val - 1 }) }), target, session))
    .toMatchObject({ balance: "failed", evidence: 2 });
  expect(periodicFacts(facts({ Assets: usd({ ...row, val: 0 }) }), target, session))
    .toMatchObject({ balance: "missing", evidence: 1, tags: ["Assets"] });
  expect(periodicFacts(facts(undefined), target, session))
    .toMatchObject({ balance: "missing", evidence: 0, tags: [] });
});

it("requires the amendment's own filing and period for both totals", () => {
  const amendment = { ...target, form: "10-Q/A", accession: "0000000456-26-000002" };
  const amended = { ...row, form: amendment.form, accn: amendment.accession };
  expect(periodicFacts(facts(pair), amendment, session)).toMatchObject({ balance: "missing", evidence: 0 });
  expect(periodicFacts(facts({ Assets: usd(row, amended), [claims]: usd(row, { ...amended, end: "2025-12-31" }) }),
    amendment, session)).toMatchObject({ balance: "missing", evidence: 1 });
  expect(periodicFacts(facts({ Assets: usd(row, amended), [claims]: usd(amended) }), amendment, session))
    .toMatchObject({ balance: "tied", evidence: 2 });
});

it("withholds ambiguous or unusable target rows even alongside a valid total", () => {
  for (const change of [{ filed: "2026-11-30" }, { form: "10-Q/A" }, { start: "2026-01-01" },
    { end: "2026-09-31" }, { val: null }, { val: "234567891" }, { val: row.val + 1 },
    { val: Number.MAX_SAFE_INTEGER + 1 }, { val: -1 }, { val: 1.2 }]) {
    expect(periodicFacts(facts({ ...pair, Assets: usd(row, { ...row, ...change }) }), target, session))
      .toMatchObject({ balance: "exception", evidence: 1, tags: [claims] });
  }
  for (const units of [{ EUR: [row] }, { USD: [row], shares: [row] }])
    expect(periodicFacts(facts({ ...pair, Assets: { units } }), target, session).balance).toBe("exception");
});

it("rejects invalid identity, filing metadata and dates after the exchange cutoff", () => {
  const bytes = facts(pair);
  for (const change of [{ cik: "123" }, { cik: "0000000000" }, { form: "8-K" }, { accession: "bad" },
    { period: "2026-11-28" }, { filed: "2026-11-30" }, { accepted: "2026-11-27" },
    { accepted: session + "T18:00:00.0001Z" }, { accepted: session + "T18:00:01Z" }])
    expect(() => periodicFacts(bytes, { ...target, ...change }, session)).toThrow();
  for (const cik of [null, 124, "123", "0000000123"])
    expect(() => periodicFacts(facts(pair, cik), target, session)).toThrow();
  expect(() => periodicFacts(bytes, target, "2026-11-28")).toThrow();
});

it("bounds malformed input and does not echo parser diagnostics", () => {
  for (const bytes of [Buffer.from("private text"), Buffer.from([255])])
    expect(() => periodicFacts(bytes, target, session)).toThrow(/^Invalid SEC Company Facts encoding or JSON$/);
  for (const bytes of [facts([]), facts({ Assets: { units: [] } }),
    facts({ Assets: { units: { USD: Array(100_001).fill(null) } } }), new Uint8Array(32 * 1024 * 1024 + 1)])
    expect(() => periodicFacts(bytes, target, session)).toThrow(/SEC Company Facts/);
});

it("requires a strict, internally consistent report", () => {
  const review = periodicFacts(facts(pair), target, session);
  for (const change of [{ raw: row }, { digest: "private" }, { tags: ["Assets", "Other"] },
    { tags: ["Assets", "Assets"] }, { evidence: Infinity }, { evidence: 1 }, { balance: "approved" },
    { balance: "missing" }, { tags: [], evidence: 0 }])
    expect(FactReview.safeParse({ ...review, ...change }).success).toBe(false);
});
