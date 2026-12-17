import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BODY_LIMIT, proposalBody, registerLines } from "../../scripts/refresh/registerNote.mjs";

/**
 * P7 (plan of Dec 16, 2026; audit I2): the bot's pull request body carried the whole register at about 300 characters a
 * filing, and GitHub rejects a body over 65,536 characters, about 213 filings: the merge step failed after CI passed.
 */

const eleven = JSON.parse(readFileSync("tests/fixtures/registers/eleven.json", "utf8"));
const head = "a".repeat(40);
const frame = {
  before: "Data only. Snapshot " + "e".repeat(64) + ". Automated CI https://github.com/Vekbat/deepvalue/actions/runs/49999999999.\n\n",
  after: "\n\nEvidence SHA-256 " + "b".repeat(64),
  full: ["https://github.com/Vekbat/deepvalue/blob/" + head + "/src/data/universe/pending-filings.json",
    "https://github.com/Vekbat/deepvalue/actions/runs/49999999998"],
};

/** A register of `count` issuers, each withheld for `per` 8-K filings with a long item list, and `releases` notes. */
function register(count: number, per: number, releases = 0) {
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  const event = (i: number, j: number) => ({
    cik: pad(1000000 + i, 10), accession: pad(1000000 + i, 10) + "-26-" + pad(900000 + i * 10 + j, 6), filed: "2026-12-15",
    accepted: "2026-12-15T21:05:00.000Z", form: j % 2 ? "8-K/A" : "8-K", period: "2026-12-15", classification: "other",
    items: ["1.01", "2.03", "7.01", "8.01", "9.01"],
  });
  const ticker = (i: number) => "T" + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26) % 26) + i;
  return {
    schema: 1, asOf: "2026-12-18",
    issuers: Array.from({ length: count }, (_, i) => ({
      ticker: ticker(i), held: { asOf: "2026-12-11", price: 123.45, value: 98.76, method: "Peer EV / EBITDA", gap: -0.2 },
      events: Array.from({ length: per }, (_, j) => ({ symbol: ticker(i), event: event(i, j) })),
    })),
    releases: Array.from({ length: releases }, (_, i) => ({ ticker: ticker(1000 + i), event: { ...event(1000 + i, 0), items: ["2.02", "9.01"] } })),
  };
}
const bytes = (s: string) => Buffer.byteLength(s, "utf8");
const filings = (body: string) => body.split("\n").filter((line) => line.startsWith("  - ")).length;

describe("the pull request body", () => {
  it("carries the whole register, as before, while it fits", () => {
    const body = proposalBody(eleven, frame);
    expect(body).toBe(frame.before + registerLines(eleven).join("\n") + frame.after);
    expect(body).not.toContain("Listed above");
    expect(body).toContain("Snapshot " + "e".repeat(64) + ".");
  });

  it("preserves a hold and separate cited filings for the same issuer when the list is capped", () => {
    const mixed = register(1, 1, 1500);
    const held = mixed.issuers[0];
    held.ticker = held.events[0].symbol = "IP";
    Object.assign(held.events[0].event, { unreadItems: true, items: [] });
    const [generic, deal, earnings] = mixed.releases;
    Object.assign(generic.event, { form: "OTHER/A", items: [] });
    deal.ticker = "IP";
    Object.assign(deal.event, { form: "425", items: [], cik: held.events[0].event.cik });
    const body = proposalBody(mixed, frame);
    expect(bytes(body)).toBeLessThan(BODY_LIMIT);
    expect(body).toContain("- IP held at $98.76");
    expect(body).toContain("8-K (item list unreadable) " + held.events[0].event.accession);
    expect(body).toContain("earnings releases, pending deals, unreviewed filings");
    expect(body).toContain("SEC filing amendment " + generic.event.accession);
    expect(body).toContain("- IP · 425 " + deal.event.accession);
    expect(body).toContain("8-K " + earnings.event.accession);
    expect(body).toMatch(/1 of 1 withheld issuers .* and \d+ of 1500 noted filings/);
    for (const link of frame.full) expect(body).toContain(link);
  });

  it("keeps a 300-filing register under 60,000 characters and links the full register", () => {
    const big = register(150, 2, 40);
    // Reproduced: the uncapped body is far over GitHub's 65,536-character limit.
    const uncapped = frame.before + registerLines(big).join("\n") + frame.after;
    expect(uncapped.length).toBeGreaterThan(65536);
    const body = proposalBody(big, frame);
    expect(BODY_LIMIT).toBe(60000);
    expect(body.length).toBeLessThan(60000);
    expect(bytes(body)).toBeLessThan(60000);
    expect(body.startsWith(frame.before) && body.endsWith(frame.after)).toBe(true);
    // Whole entries only: every issuer listed comes with both filings and their clearing rows.
    const listed = body.split("\n").filter((line) => /^- T/.test(line)).length;
    expect(listed).toBeGreaterThan(50);
    expect(listed).toBeLessThan(150);
    expect(filings(body)).toBe(listed * 2);
    expect(body.split("\n").filter((line) => line.includes("clear with `[")).length).toBe(listed * 2);
    expect(body).toContain("Listed above: " + listed + " of 150 withheld issuers (" + listed * 2 + " of 300 filings) and 0 of 40 noted filings");
    for (const link of frame.full) expect(body).toContain(link);
    // It fills the space: one more issuer would not have fit.
    expect(bytes(body) + 2 * 300).toBeGreaterThan(60000 - 1000);
  });

  it("holds the limit in bytes for any size of register, and lists releases once every issuer fits", () => {
    for (const [count, per, releases] of [[0, 0, 1500], [1, 300, 0], [300, 1, 0], [80, 1, 1500], [500, 3, 500]]) {
      const body = proposalBody(register(count, per, releases), frame);
      expect(bytes(body), `${count} ${per} ${releases}`).toBeLessThan(60000);
    }
    const releasesOnly = proposalBody(register(10, 1, 1500), frame);
    expect(releasesOnly).toMatch(/Listed above: 10 of 10 withheld issuers \(10 of 10 filings\) and \d+ of 1500 noted filings/);
    // A single issuer too large to fit is counted, not cut mid-entry.
    const one = proposalBody(register(1, 300, 0), frame);
    expect(filings(one)).toBe(0);
    expect(one).toContain("Listed above: 0 of 1 withheld issuers (0 of 300 filings)");
  });

  it("refuses a link outside the repository and a missing frame", () => {
    expect(() => proposalBody(eleven, { ...frame, full: ["https://example.com/register.json"] })).toThrow();
    expect(() => proposalBody(eleven, { ...frame, full: [] })).toThrow();
    expect(() => proposalBody(eleven, { ...frame, full: ["https://github.com/Vekbat/deepvalue/blob/x y"] })).toThrow();
    expect(() => proposalBody({ issuers: [] }, frame)).toThrow("Missing withheld issuer register");
  });
});
