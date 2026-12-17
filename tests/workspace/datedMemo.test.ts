import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { memoSegments, memoText } from "@/ai/memoText";
import type { Memo } from "@/ai/memo";
import { evidenceKey, unsupportedDates } from "@/workspace/brief";
import {
  STALE_AFTER_DAYS, STALE_CODES, STALE_TEXT, anchorLabels, cents, closeLabel, closePeriod, daysBetween, hasWithdrawal, isoDate, memoAnchor, movedOver10,
  staleCodes, staleReasons, staleSentence, storedEvidence, withdrawal, type DatedPin, type MemoAnchor, type MemoBasis, type MemoNow,
} from "@/workspace/datedMemo";
import { readMemoBasis } from "@/workspace/memoBasis";

vi.mock("server-only", () => ({}));

type Draft = { digest: string; evidence: string; memo: Memo };
const drafts: Record<string, Draft> = JSON.parse(readFileSync("src/ai/saved/memos-2026-12-11.json", "utf8"));
const research: Record<string, { company: string; cik: string }> = Object.fromEntries(readFileSync("src/ai/saved/research-2026-12-08.jsonl", "utf8")
  .trimEnd().split("\n").map((line) => { const row = JSON.parse(line); return [row.ticker, row]; }));
const names: Record<string, string> = Object.fromEntries(Object.entries(research).map(([ticker, row]) => [ticker, row.company]));
const basis = readMemoBasis();

/** The model exactly as the memo was written on it: no rule may fire. */
const unchanged = (b: MemoBasis, a: MemoAnchor): MemoNow => ({
  asOf: a.asOf, price: a.price / 100, headline: a.headline === null ? null : a.headline / 100,
  range: a.range ? [a.range[0] / 100, a.range[1] / 100] : null, method: b.method, multiple: b.multiple, report: b.report, transaction: b.transaction, held: false,
});

describe("the stored evidence of the Dec 11, 2026 memos", () => {
  it("dates and anchors every reviewed memo from its own evidence, and links every figure in it there", () => {
    expect(basis.memos).toBe("src/ai/saved/memos-2026-12-11.json");
    expect(basis.asOf).toBe("2026-12-11");
    expect(Object.keys(basis.issuers).sort()).toEqual(Object.keys(drafts).sort());
    let operating = 0, specialist = 0, figures = 0;
    for (const [ticker, draft] of Object.entries(drafts)) {
      const stored = storedEvidence(draft.evidence);
      expect(stored, ticker).not.toBeNull();
      expect(stored!.ticker, ticker).toBe(ticker);
      expect(stored!.asOf, ticker).toBe("2026-12-11");
      const b = basis.issuers[ticker]!;
      expect(b.digest, ticker).toBe(draft.digest);
      expect(stored!.kind === "operating", ticker).toBe(b.kind === "operating");
      if (stored!.kind === "operating") operating++;
      else specialist++;
      const anchor = memoAnchor(stored!, b);
      expect(anchor, ticker).not.toBeNull();
      expect(anchor!.price, ticker).toBeGreaterThan(0);
      // On exactly the evidence it was written from, no rule withdraws a memo.
      expect(staleReasons(b, anchor!, unchanged(b, anchor!)), ticker).toEqual([]);
      // Every figure and date in the memo is found in its stored evidence, read with the close it was written at.
      const request = { company: names[ticker]!, asOf: stored!.asOf, facts: stored!.facts };
      const segments = memoSegments(memoText(draft.memo), request).filter((s) => s.kind === "figure");
      expect(segments.filter((s) => s.fact === null).map((s) => s.text), ticker).toEqual([]);
      expect(unsupportedDates(memoText(draft.memo), request), ticker).toEqual([]);
      figures += segments.length;
    }
    expect([operating, specialist]).toEqual([423, 77]);
    expect(figures).toBeGreaterThan(18_000);
  });

  it("reads operating and specialist evidence keys back exactly", () => {
    const a = storedEvidence(drafts.A!.evidence)!;
    expect(a).toMatchObject({ ticker: "A", kind: "operating", asOf: "2026-12-11", price: 17613 });
    expect(evidenceKey("A", a.facts)).toBe(drafts.A!.evidence);
    expect(memoAnchor(a, basis.issuers.A!)).toEqual({ asOf: "2026-12-11", price: 17613, headline: 8551, range: [14902, 16995] });
    const jpm = storedEvidence(drafts.JPM!.evidence)!;
    expect(jpm).toMatchObject({ ticker: "JPM", kind: "specialist", asOf: "2026-12-11", price: 30290 });
    // The specialist's close is appended as it was when the memo was checked (scripts/briefs.ts).
    expect(jpm.facts.at(-1)).toEqual({ label: "Share price", value: "$302.90" });
    expect(evidenceKey(JSON.stringify(["JPM", 302.9, "2026-12-11"]), jpm.facts.slice(0, -1))).toBe(drafts.JPM!.evidence);
    expect(memoAnchor(jpm, basis.issuers.JPM!)).toEqual({ asOf: "2026-12-11", price: 30290, headline: 24479, range: [20603, 29801] });
    // A valuation withheld at that close: no headline, and no peer range in the evidence.
    expect(memoAnchor(storedEvidence(drafts.COST!.evidence)!, basis.issuers.COST!)).toEqual({ asOf: "2026-12-11", price: 104888, headline: null, range: null });
    expect(memoAnchor(storedEvidence(drafts.KKR!.evidence)!, basis.issuers.KKR!)).toMatchObject({ headline: null, range: null });
    // A negative DCF value is read with its sign.
    expect(memoAnchor(storedEvidence(drafts.AEE!.evidence)!, { ...basis.issuers.AEE!, method: "dcf" })!.headline).toBe(-5519);
  });

  it("refuses evidence it cannot date or anchor", () => {
    expect(storedEvidence("not json")).toBeNull();
    expect(storedEvidence(JSON.stringify(["A", [["Revenue", "$1 million"]]]))).toBeNull();
    expect(storedEvidence(JSON.stringify(["A", [["Share price, Dec 11, 2026", "$1.00"], ["Share price, Dec 12, 2026", "$1.00"]]]))).toBeNull();
    expect(storedEvidence(JSON.stringify(["A", [["Share price, Feb 30, 2026", "$1.00"]]]))).toBeNull();
    expect(storedEvidence(JSON.stringify([JSON.stringify(["JPM", -1, "2026-12-11"]), []]))).toBeNull();
    expect(storedEvidence(JSON.stringify([JSON.stringify(["JPM", 1, "2026-13-11"]), []]))).toBeNull();
    const stored = storedEvidence(drafts.A!.evidence)!;
    const broken = { ...stored, facts: stored.facts.map((f) => f.label === "DCF value per share, base case" ? { ...f, value: "about $85" } : f) };
    expect(memoAnchor(broken, basis.issuers.A!)).toBeNull();
    expect(memoAnchor(stored, { ...basis.issuers.JPM!, kind: "bank" })).toBeNull();
  });

  it("names the labels each method's headline and range are read from", () => {
    expect(anchorLabels({ kind: "operating", method: "dcf", multiple: "evEbitda" })).toEqual({
      headline: "DCF value per share, base case", range: "Value per share on peers' EV / EBITDA, lower to upper quartile" });
    expect(anchorLabels({ kind: "operating", method: "priceEarnings", multiple: "priceEarnings" })).toEqual({
      headline: "Value per share on peers' median P / E", range: "Value per share on peers' P / E, lower to upper quartile" });
    expect(anchorLabels({ kind: "operating", method: "none", multiple: "evEbitda" }).headline).toBeNull();
    expect(anchorLabels({ kind: "reit", method: "Net asset value", multiple: null })).toEqual({ headline: "Value per share", range: "Value per share" });
  });

  it("is fixed by its checksum", () => {
    expect(() => readMemoBasis("0".repeat(64))).toThrow("Memo basis checksum mismatch");
  });

  it("names the issuer each memo is about by CIK, as the Dec 8 research archive does independently", () => {
    for (const [ticker, b] of Object.entries(basis.issuers)) {
      expect(b.cik, ticker).toMatch(/^\d{10}$/);
      expect(b.cik, ticker).toBe(research[ticker]!.cik);
      expect(b.company, ticker).toBe(research[ticker]!.company);
    }
  });
});

describe("amounts and dates", () => {
  it("reads dollar amounts to the cent, with the sign in parentheses", () => {
    expect(cents("$1,048.88")).toBe(104888);
    expect(cents("($55.19)")).toBe(-5519);
    expect(cents("$0.00")).toBe(0);
    for (const text of ["$(55.19)", "($55.19", "$55.19)", "$55.1", "55.19", "$55.19 a share", "Withheld"]) expect(cents(text), text).toBeNull();
  });
  it("reads the evidence's dates back to ISO and names a close", () => {
    expect(isoDate("Dec 11, 2026")).toBe("2026-12-11");
    expect(isoDate("Sep 1, 2026")).toBe("2026-09-01");
    expect(isoDate("Feb 29, 2027")).toBeNull();
    expect(isoDate("December 11, 2026")).toBeNull();
    expect(closeLabel("2026-12-11")).toBe("Dec 11, 2026 close");
    // A stored figure is shown at its close, once: a label that already names the day is not dated twice.
    expect(closePeriod("Share price, Dec 11, 2026", "2026-12-11")).toBeUndefined();
    expect(closePeriod("Share price, Dec 1, 2026", "2026-12-11")).toBe("Dec 11, 2026 close");
    expect(closePeriod("Value per share", "2026-12-11")).toBe("Dec 11, 2026 close");
    expect(daysBetween("2026-12-11", "2027-03-12")).toBe(91);
  });
});

// A memo on an operating company at a $100.00 close, a $120.00 DCF headline and a $90.00 to $110.00 peer range.
const BASIS: MemoBasis = {
  digest: "a".repeat(64), cik: "0000000001", company: "Example", kind: "operating", method: "dcf", multiple: "evEbitda",
  report: { form: "10-Q", accession: "0000000001-26-000001", filed: "2026-11-01" }, transaction: null,
};
const ANCHOR: MemoAnchor = { asOf: "2026-12-11", price: 10000, headline: 12000, range: [9000, 11000] };
const NOW: MemoNow = { asOf: "2026-12-18", price: 100, headline: 120, range: [90, 110], method: "dcf", multiple: BASIS.multiple, report: BASIS.report, transaction: null, held: false };
const codes = (now: Partial<MemoNow>, basis: Partial<MemoBasis> = {}, anchor: Partial<MemoAnchor> = {}) =>
  staleReasons({ ...BASIS, ...basis }, { ...ANCHOR, ...anchor }, { ...NOW, ...now }).map((r) => r.code);

describe("the staleness rules", () => {
  it("keeps a memo whose company has not changed beyond a week's price date", () => {
    expect(codes({})).toEqual([]);
  });

  it("withdraws a held issuer's memo", () => {
    expect(codes({ held: true, method: "none", headline: null, range: [50, 60] })).toEqual(["filing-hold"]);
    expect(codes({ held: true, price: 130, headline: 100, method: "none", report: null, transaction: "Note.", asOf: "2027-04-01" }))
      .toEqual(["filing-hold", "new-report", "price-move", "transaction-note", "age"]);
  });

  it("only compares ranges on the same multiple, even when the headline is unchanged", () => {
    expect(codes({ range: [50, 60] }, { multiple: "priceEarnings" })).toEqual([]);
    expect(codes({ range: [50, 60], multiple: null }, { multiple: null })).toEqual(["price-crossed-range"]);
  });

  it("withdraws on a new 10-Q or 10-K in the statements, including an amendment, and on losing one", () => {
    expect(codes({ report: { form: "10-K", accession: "0000000001-27-000001", filed: "2027-02-20" } })).toEqual(["new-report"]);
    expect(codes({ report: { ...BASIS.report!, form: "10-Q/A", accession: "0000000001-26-000099" } })).toEqual(["new-report"]);
    expect(codes({ report: null })).toEqual(["new-report"]);
    expect(codes({ report: { ...BASIS.report! } })).toEqual([]);
  });

  it("withdraws when the headline method changes", () => {
    expect(codes({ method: "evEbitda" })).toEqual(["method"]);
  });

  it("never treats non-finite observations as inside the tolerance", () => {
    for (const value of [NaN, Infinity, -Infinity]) expect(movedOver10(100, value)).toBe(true);
  });

  it("withdraws on a price move over 10%, never at exactly 10%", () => {
    // Without a range, so the move alone is tested; the price stays below the $120.00 value.
    const alone = { range: null };
    expect(codes({ price: 110, ...alone })).toEqual([]);
    expect(codes({ price: 90, ...alone })).toEqual([]);
    expect(codes({ price: 110.001, ...alone })).toEqual(["price-move"]);
    expect(codes({ price: 89.999, ...alone })).toEqual(["price-move"]);
    // Exact in tenths of a cent at any amount: $176.13 moves at $193.743 and $158.517.
    expect(movedOver10(17613, 193.743)).toBe(false);
    expect(movedOver10(17613, 193.744)).toBe(true);
    expect(movedOver10(17613, 158.517)).toBe(false);
    expect(movedOver10(17613, 158.516)).toBe(true);
  });

  it("withdraws on a headline move over 10%, never at exactly 10%, for a negative or zero headline too", () => {
    const range = { range: null };
    expect(codes({ headline: 132, ...range })).toEqual([]);
    expect(codes({ headline: 108, ...range })).toEqual([]);
    expect(codes({ headline: 132.001, ...range })).toEqual(["headline-move"]);
    expect(codes({ headline: 107.999, ...range })).toEqual(["headline-move"]);
    // A negative DCF value: -$55.19 moves outside -$60.709 to -$49.671.
    const negative = { price: 100, headline: -55.19 };
    expect(codes({ ...negative, headline: -60.709 }, {}, { headline: -5519 })).toEqual([]);
    expect(codes({ ...negative, headline: -60.71 }, {}, { headline: -5519 })).toEqual(["headline-move"]);
    expect(codes({ ...negative, headline: -49.67 }, {}, { headline: -5519 })).toEqual(["headline-move"]);
    expect(movedOver10(0, 0)).toBe(false);
    expect(movedOver10(0, 0.01)).toBe(true);
  });

  it("withdraws when a value per share is withheld or restored, without also counting it as a move", () => {
    expect(codes({ headline: null })).toEqual(["headline-availability"]);
    expect(codes({}, {}, { headline: null })).toEqual(["headline-availability"]);
    expect(codes({ headline: null }, {}, { headline: null })).toEqual([]);
  });

  it("withdraws when the price reaches or crosses the headline value", () => {
    // $100.00 against $105.00 at the close: below. Reaching it, or the value falling to it, crosses.
    const near = { headline: 10500 };
    expect(codes({ price: 104.99, headline: 105, range: null }, {}, near)).toEqual([]);
    expect(codes({ price: 105, headline: 105, range: null }, {}, near)).toEqual(["price-crossed-headline"]);
    expect(codes({ price: 105.01, headline: 105, range: null }, {}, near)).toEqual(["price-crossed-headline"]);
    expect(codes({ price: 100, headline: 99.99, range: null }, {}, near)).toEqual(["price-crossed-headline"]);
    // A memo written at the value: any move off it crosses.
    expect(codes({ price: 100, headline: 100 }, {}, { headline: 10000 })).toEqual([]);
    expect(codes({ price: 100.01, headline: 100 }, {}, { headline: 10000 })).toEqual(["price-crossed-headline"]);
  });

  it("withdraws when the price moves across the peer or modeled range, the bounds counted inside", () => {
    expect(codes({ price: 105, range: [104, 110] })).toEqual([]);
    expect(codes({ price: 105, range: [105, 110] })).toEqual([]);
    expect(codes({ price: 105, range: [105.01, 110] })).toEqual(["price-crossed-range"]);
    expect(codes({ price: 95, range: [90, 95] })).toEqual([]);
    expect(codes({ price: 95, range: [90, 94.99] })).toEqual(["price-crossed-range"]);
    // From below the range at the close to inside it now.
    expect(codes({ price: 100, range: [95, 105] }, {}, { range: [10100, 11000] })).toEqual(["price-crossed-range"]);
    // No range on one side: nothing to cross.
    expect(codes({ range: null })).toEqual([]);
    expect(codes({ price: 105, range: [90, 100] }, {}, { range: null })).toEqual([]);
  });

  it("withdraws when a transaction note is added, revised or removed", () => {
    expect(codes({ transaction: "Bought X (SEC 1)." })).toEqual(["transaction-note"]);
    expect(codes({ transaction: "Bought X (SEC 2)." }, { transaction: "Bought X (SEC 1)." })).toEqual(["transaction-note"]);
    expect(codes({ transaction: null }, { transaction: "Bought X (SEC 1)." })).toEqual(["transaction-note"]);
    expect(codes({ transaction: "Bought X (SEC 1)." }, { transaction: "Bought X (SEC 1)." })).toEqual([]);
  });

  it("withdraws 13 weeks after the close, not a day sooner", () => {
    expect(STALE_AFTER_DAYS).toBe(13 * 7);
    expect(codes({ asOf: "2027-03-11" })).toEqual([]);
    expect(codes({ asOf: "2027-03-12" })).toEqual(["age"]);
    expect(codes({ asOf: "2027-06-11" })).toEqual(["age"]);
  });

  it("lists every reason that applies, in a fixed order, with the figures for the rewrite lane", () => {
    const reasons = staleReasons(BASIS, ANCHOR, { ...NOW, price: 130, headline: 100, method: "evEbitda", transaction: "Note.", asOf: "2027-04-01",
      report: { form: "10-K", accession: "0000000001-27-000001", filed: "2027-02-20" }, range: [80, 95] });
    expect(reasons.map((r) => r.code)).toEqual(["new-report", "method", "price-move", "headline-move",
      "price-crossed-headline", "price-crossed-range", "transaction-note", "age"]);
    expect(reasons.find((r) => r.code === "price-move")!.detail).toBe("Share price $100.00 at 2026-12-11, now $130.00 at 2027-04-01");
    expect(reasons.find((r) => r.code === "new-report")!.detail).toContain("10-K filed 2027-02-20 (SEC 0000000001-27-000001)");
    expect(reasons.map((r) => r.code).every((c, i, all) => STALE_CODES.indexOf(c) > (i ? STALE_CODES.indexOf(all[i - 1]!) : -1))).toBe(true);
  });

  it("names the reasons on the page in words only", () => {
    expect(staleSentence(["price-move"])).toBe("the share price moved more than 10%");
    expect(staleSentence(["price-move", "transaction-note", "age"])).toBe(
      "the share price moved more than 10%, a transaction note changed and 13 weeks have passed since that close");
    for (const code of STALE_CODES) expect(STALE_TEXT[code]).not.toMatch(/\$/);
  });

  it("reads a stored pin's reasons only when every one is a known rule", () => {
    // briefs.json is imported as JSON, so a pin's reasons arrive as plain strings.
    const stored: string[] = JSON.parse(JSON.stringify(["new-report", "age"]));
    expect(staleCodes(stored)).toEqual(["new-report", "age"]);
    expect(staleCodes([...STALE_CODES])).toEqual([...STALE_CODES]);
    expect(staleCodes([])).toBeUndefined();
    expect(staleCodes(["age", "price"])).toBeUndefined();
    expect(staleCodes(["AGE"])).toBeUndefined();
  });
});

describe("withdrawal, which only a new reviewed memo undoes", () => {
  const memo = { digest: "a".repeat(64), reviewDigest: "b".repeat(64) };
  const pin = (change: Partial<DatedPin> = {}): DatedPin => ({ ...memo, asOf: "2026-12-11", cik: "0000000001", company: "Example", ...change });

  it("blocks a matching evidence pin until a new review, even when the previous withdrawal is unreadable", () => {
    const held = pin({ stale: ["filing-hold"], withdrawn: "2026-12-11" });
    expect(hasWithdrawal(held, memo)).toBe(true);
    expect(withdrawal(held, memo, [], held.asOf)).toEqual({ stale: held.stale, withdrawn: held.asOf });
    expect(hasWithdrawal(pin({ withdrawn: "2026-12-18" }), memo)).toBe(true);
    const future = { ...held, withdrawn: "2026-12-18" };
    expect(hasWithdrawal(future, memo)).toBe(true);
    expect(withdrawal(future, memo, [], held.asOf)).toBeNull();
    expect(hasWithdrawal(held, { ...memo, reviewDigest: "c".repeat(64) })).toBe(false);
    expect(hasWithdrawal(pin(), memo)).toBe(false);
  });

  it("starts at the close a rule first fires", () => {
    expect(withdrawal(undefined, memo, [], "2026-12-18")).toBeUndefined();
    expect(withdrawal(pin(), memo, [], "2026-12-18")).toBeUndefined();
    expect(withdrawal(pin(), memo, ["price-move"], "2026-12-18")).toEqual({ stale: ["price-move"], withdrawn: "2026-12-18" });
  });

  it("stays withdrawn when every rule passes again: a hold that clears, a price that comes back", () => {
    // Held on Dec 18; on Dec 24 the hold has cleared and nothing else fires. The Dec 11 memo does not return.
    const held = withdrawal(pin(), memo, ["filing-hold"], "2026-12-18")!;
    expect(held).toEqual({ stale: ["filing-hold"], withdrawn: "2026-12-18" });
    expect(withdrawal(pin(held), memo, [], "2026-12-24")).toEqual({ stale: ["filing-hold"], withdrawn: "2026-12-18" });
    // A price excursion that reverses.
    const moved = withdrawal(pin(), memo, ["price-move", "price-crossed-headline"], "2026-12-18")!;
    expect(withdrawal(pin(moved), memo, [], "2027-01-08")).toEqual(moved);
  });

  it("adds later reasons in rule order and keeps the first close", () => {
    const first = { stale: ["transaction-note"], withdrawn: "2026-12-18" };
    expect(withdrawal(pin(first), memo, ["age", "new-report"], "2027-03-12")).toEqual({
      stale: ["new-report", "transaction-note", "age"], withdrawn: "2026-12-18" });
  });

  it("starts afresh only for a different reviewed memo", () => {
    const first = { stale: ["filing-hold"], withdrawn: "2026-12-18" };
    expect(withdrawal(pin(first), { ...memo, reviewDigest: "c".repeat(64) }, [], "2026-12-24")).toBeUndefined();
    expect(withdrawal(pin(first), { ...memo, digest: "d".repeat(64) }, [], "2026-12-24")).toBeUndefined();
    expect(withdrawal(pin({ ...first, reviewDigest: "c".repeat(64) }), memo, ["age"], "2027-03-12"))
      .toEqual({ stale: ["age"], withdrawn: "2027-03-12" });
  });

  it("refuses a published withdrawal it cannot read rather than drop it", () => {
    expect(withdrawal(pin({ stale: ["age"], withdrawn: "2027-02-29" }), memo, [], "2027-03-01")).toBeNull();
    expect(withdrawal(pin({ stale: ["age"], withdrawn: "2028-02-29" }), memo, [], "2028-03-01")?.withdrawn).toBe("2028-02-29");
    for (const change of [{ stale: ["not-a-rule"], withdrawn: "2026-12-18" }, { stale: [], withdrawn: "2026-12-18" },
      { stale: ["age"] }, { withdrawn: "2026-12-18" }, { stale: ["age"], withdrawn: "Dec 18, 2026" },
      { stale: ["age"], withdrawn: "2026-12-10" }, { stale: ["age"], withdrawn: "2026-12-31" }]) {
      expect(withdrawal(pin(change), memo, [], "2026-12-24"), JSON.stringify(change)).toBeNull();
    }
  });
});
