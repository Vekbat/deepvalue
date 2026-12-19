// The AI filing reader's code checks and fixed table (scripts/refresh/filingReader.ts, plan Q1), offline: every answer
// is a fixture (tests/helpers/filingReader.ts), bound to the exact request the stage recomputes. Each failure path leaves
// the issuer withheld; the table measures what the documents say, at exact bounds; enterprise value is the saved
// comparables', traced, never zero. The adversarial cases are the review of 57ccd46b (B2-B4, I4, I5): a read may never
// reach a better outcome than the code's own evidence supports.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import { releaseNote } from "@/data/universe/filingHolds";
import {
  BATCH_DISCOUNT, checkRead, customIdFor, decide, decideAll, decidePackets, enterpriseValue, excerpt, EXHIBIT_TOKENS, FilingDecisions,
  firstExhibit, FIRST_READ, nextDecisions, normalized, prepare, quotedDates, readCeiling, readCost, ReaderEvidence, readerEvidence, ReaderPacket,
  ReaderReads, readerRequest, ReaderRequests, retryKeys, scanAmounts, screen, SECOND_READ, verifyReaderRegister, type FilingDecision, type RawRead,
  type ValidRead,
} from "../../scripts/refresh/filingReader";
import { readerText, scanForeign, unknownScale } from "../../scripts/refresh/filingReaderText";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import { checkedJson } from "../../scripts/refresh/tree";
import { answer, COMPARABLES, COVER, event, failed, formCover, ok, packet, raw, reads, second, SESSION, SIGNATURE } from "../helpers/filingReader";

const EV = enterpriseValue("ADBE", COMPARABLES);
type Reads = Partial<Record<"first" | "second", RawRead>>;
const run = (p = packet(NOTES, null), rs: Reads = {}, skipped: Partial<Record<"first" | "second", string>> = {}, ev = EV) =>
  decide({ packet: p, ev, asOf: SESSION, reads: rs, skipped });
/** A filing decided from a first read answering `value` and, where the code asks for one, a second answering `again`. */
const both = (p: ReturnType<typeof packet>, value: unknown, again: unknown = value, ev = EV) => {
  const [first, next] = reads(p, ev, ok(value), ok(again));
  return run(p, { first, second: next }, {}, ev);
};
const NOTES = "On December 15, 2026, the Company completed the issuance of $2 billion aggregate principal amount of 5.25% senior notes due 2036.";
const effect = (usd: number, quote = NOTES) => ({ usd, role: "effect" as const, description: "senior notes issued", quote });
const other = (usd: number, quote: string) => ({ usd, role: "other" as const, description: "another figure", quote });
const dated = { date: "2026-12-15", description: "issuance", quote: "On December 15, 2026, the Company completed" };
const withheld = (d: FilingDecision, rule: FilingDecision["rule"], retry = false) => {
  expect([d.outcome, d.rule, d.retry, d.note], d.reason).toEqual(["withhold", rule, retry, null]);
};
const GOVERNANCE = "On December 15, 2026, the Board of Directors appointed Jane Doe as a director of the Company.";
const governance = (quote = GOVERNANCE, over: Partial<ValidRead> = {}) =>
  answer(quote, { event: { kind: "governance", quote }, effect: { status: "none", quote }, ...over });

describe("enterprise value from saved data", () => {
  it("is diluted shares x price + net debt and other claims, traced to each field", () => {
    expect(EV).toMatchObject({ value: 1e11, price: 100, dilutedShares: 1e9, netDebtAndOtherClaims: 0, priceAsOf: "2026-12-11", missing: null,
      source: "src/data/reference/peer-multiples.json" });
    // ADBE as main saves it on Dec 11, 2026, computed independently: 389,200,000 x $207.89 = $80,910,788,000, plus
    // $724,000,000 of net debt and other claims.
    const saved = JSON.parse(readFileSync("src/data/reference/peer-multiples.json", "utf8"));
    expect(enterpriseValue("ADBE", saved).value).toBeCloseTo(81_634_788_000, 0);
  });

  it("is missing, never zero, for an issuer with no usable saved value", () => {
    expect(enterpriseValue("JPM", COMPARABLES)).toMatchObject({ value: null, missing: "no saved comparables for JPM" });
    expect(enterpriseValue("BA", COMPARABLES).missing).toMatch(/^the saved comparables exclude BA: /);
    const bad = (c: object) => enterpriseValue("ADBE", { priceDate: "2026-12-11", companies: { ADBE: { ...COMPARABLES.companies.ADBE, ...c } } });
    expect(bad({ price: undefined }).value).toBeNull();
    expect(bad({ dilutedShares: 0 }).value).toBeNull();
    expect(bad({ netDebtAndOtherClaims: -2e11 }).missing).toMatch(/not positive/);
    expect(bad({ netDebtAndOtherClaims: null }).value).toBeNull();
  });
});

describe("the fixed table, measured on the documents' own amounts", () => {
  const text = (amount: string) => "On December 15, 2026, the Company completed the issuance of " + amount + " aggregate principal amount of senior notes.";
  /** A completed notes issuance of `amount` as written, read as `usd`. */
  const at = (amount: string, usd: number, ticker = "ADBE") => {
    const t = text(amount);
    const p = packet(t, null, { symbol: ticker });
    const ev = enterpriseValue(ticker, COMPARABLES);
    return run(p, { first: raw(p, ev, ok(answer(t, { amounts: [effect(usd, t)], dates: [{ ...dated, quote: t }] }))) }, {}, ev);
  };

  it("clears under 2% of enterprise value, notes 2% to 10% inclusive and withholds above", () => {
    expect([at("$1.99 billion", 1.99e9).outcome, at("$1.99 billion", 1.99e9).rule]).toEqual(["clear", "under-2pct"]);
    const two = at("$2 billion", 2e9);
    expect([two.outcome, two.rule, two.ratio]).toEqual(["note", "2-10pct", 0.02]);
    expect(two.note).toBe("a completed debt financing of $2 billion, 2.0% of the $100 billion enterprise value saved for Dec 11, 2026 " +
      "(\u201COn December 15, 2026, the Company completed the issuance of $2 billion aggregate principal amount of senior notes.\u201D)");
    expect([at("$10 billion", 1e10).outcome, at("$10 billion", 1e10).rule]).toEqual(["note", "2-10pct"]);
    withheld(at("$10.01 billion", 1.001e10), "over-10pct");
  });

  it("withholds a read whose own figure, within rounding of the document's, would land in another row (B3)", () => {
    // At $100 billion: $2 billion read as $1.991 billion would clear; $10.04 billion read as $10 billion would be noted.
    withheld(at("$2 billion", 1.991e9), "amount-mismatch");
    withheld(at("$10.04 billion", 1e10), "amount-mismatch");
    withheld(at("$1.99 billion", 2e9), "amount-mismatch");
    // Within rounding and in the same row, the document's figure is the one measured.
    expect(at("$2.5 billion", 2.49e9)).toMatchObject({ outcome: "note", ratio: 0.025 });
  });

  it("withholds any filing with a dollar amount when no enterprise value is saved, without a read", () => {
    const p = packet(text("$5 million"), null, { symbol: "BA" });
    const ev = enterpriseValue("BA", COMPARABLES);
    const d = run(p, {}, {}, ev);
    withheld(d, "ev-missing");
    expect(d.ev.missing).toMatch(/exclude BA/);
    expect(d.reads).toEqual([]);
    expect(screen(prepare(p), ev).withhold?.rule).toBe("ev-missing");
    // With no amount at all, there is nothing to measure: the read decides.
    const q = packet(GOVERNANCE, null, { symbol: "BA" });
    expect(run(q, { first: raw(q, ev, ok(governance())) }, {}, ev)).toMatchObject({ outcome: "clear", rule: "no-effect" });
  });

  it("clears no effect and an event not yet completed, and withholds anything unclear, inconsistent or unmeasured", () => {
    const g = packet(GOVERNANCE, null);
    expect(run(g, { first: raw(g, EV, ok(governance())) })).toMatchObject({ outcome: "clear", rule: "no-effect" });
    const deal = "On December 15, 2026, the Company agreed to acquire Example Corp for $500 million. The acquisition is expected to close in 2027.";
    const pending = "The acquisition is expected to close in 2027";
    const small = packet(deal, null);
    const read = answer(deal, { event: { kind: "acquisition", quote: deal }, completed: { status: "no", quote: pending }, amounts: [effect(5e8, deal)] });
    // Not material (0.5%): no second read.
    expect(run(small, { first: raw(small, EV, ok(read)) })).toMatchObject({ outcome: "clear", rule: "not-completed" });
    const n = packet(NOTES, null);
    withheld(run(n, { first: raw(n, EV, ok(answer(NOTES, { completed: { status: "unclear", quote: NOTES } }))) }), "unclear");
    withheld(run(n, { first: raw(n, EV, ok(answer(NOTES, { effect: { status: "unclear", quote: NOTES } }))) }), "unclear");
    withheld(run(n, { first: raw(n, EV, ok(answer(NOTES, { effect: { status: "none", quote: NOTES }, amounts: [effect(2e9)] }))) }), "inconsistent");
    const bare = "On December 15, 2026, the Company completed the acquisition of Example Corp.";
    const b = packet(bare, null);
    withheld(run(b, { first: raw(b, EV, ok(answer(bare, { event: { kind: "acquisition", quote: bare } }))) }), "no-amount");
  });
});

describe("every failure withholds the issuer", () => {
  const p = packet(NOTES, null);
  const good = answer(NOTES, { amounts: [effect(2e9)], dates: [dated] });
  const first = (outcome: RawRead["outcome"], over: Partial<RawRead> = {}) => run(p, { first: { ...raw(p, EV, outcome), ...over } });

  it("passes a read whose every quote, amount and date checks", () => {
    expect(first(ok(good))).toMatchObject({ outcome: "note", rule: "2-10pct", retry: false });
  });
  it("invalid output", () => {
    withheld(first(ok({ event: "acquisition" })), "invalid-output");
    withheld(first(ok({ ...good, extra: true })), "invalid-output");
    withheld(first(ok({ ...good, amounts: [{ ...effect(2e9), usd: -1 }] })), "invalid-output");
    withheld(first(failed("invalid")), "invalid-output");
  });
  it("a missing or too short quote", () => {
    withheld(first(ok({ ...good, event: { kind: "debt-financing", quote: "" } })), "missing-quote");
    withheld(first(ok({ ...good, completed: { status: "yes", quote: "closed" } })), "missing-quote");
  });
  it("a quote that is not in the documents", () => {
    withheld(first(ok({ ...good, effect: { status: "balance-sheet", quote: "the Company issued $2 billion of notes" } })), "quote-not-found");
  });
  it("an amount or date its own quote does not contain", () => {
    withheld(first(ok({ ...good, amounts: [effect(3e9)] })), "quote-unsupported");
    withheld(first(ok({ ...good, dates: [{ ...dated, date: "2026-12-16" }] })), "quote-unsupported");
  });
  it("a refusal, an invalid request, a cut-off answer and a mismatched batch row are not read again", () => {
    withheld(first(failed("refused", "The model declined to read this filing")), "read-failed");
    withheld(first(failed("invalid-request")), "read-failed");
    withheld(first(failed("truncated")), "read-failed");
    withheld(first(failed("mismatch", "The answer did not come from claude-sonnet-5-5"), { usage: null }), "read-failed");
  });
  it("a timeout, an expired batch, an error or a canceled request is read again next week", () => {
    for (const kind of ["timeout", "expired", "errored", "canceled", "auth"] as const) withheld(first(failed(kind), { usage: null }), "read-failed", true);
  });
  it("a read that does not answer this filing's request, or a reads file that does not parse", () => {
    // Recorded for another prompt (here, one built against another enterprise value): it stands for nothing sent here.
    const other = raw(p, enterpriseValue("ADBE", { ...COMPARABLES, companies: { ADBE: { ...COMPARABLES.companies.ADBE, price: 101 } } }), ok(good));
    withheld(run(p, { first: other }), "read-failed");
    withheld(first(ok(good), { model: "claude-sonnet-5" }), "read-failed");
    // Its custom_id is the request's own: the pass and the digest of exactly what was sent (I2).
    const r = raw(p, EV, ok(good));
    withheld(first(ok(good), { customId: r.customId.replace(/^r1-/, "r2-") }), "read-failed");
    withheld(first(ok(good), { customId: r.customId.slice(0, -1) + (r.customId.endsWith("0") ? "1" : "0") }), "read-failed");
    // A reads file with a malformed row does not parse; the stage then has no reads, and every filing waits for one.
    const bad = { schema: 1, session: SESSION, reads: [{ ...r, requestDigest: "not a digest" }], skipped: [], spend: { dollars: 0, unknown: { requests: 0, dollars: 0 } } };
    expect(ReaderReads.safeParse(bad).success).toBe(false);
    expect(ReaderReads.safeParse({ ...bad, reads: [{ ...r, customId: "r1-" + "a".repeat(56) }] }).success).toBe(false);
    withheld(run(p, {}), "not-read", true);
  });
  it("a filing whose documents could not be fetched", () => {
    const missing = { ...p, primary: undefined, missing: "sec.gov did not serve its documents" };
    withheld(run(missing as never), "documents-unavailable", true);
  });
  it("a filing the reader did not send, with the reason", () => {
    const d = run(p, {}, { first: "this run's allowance ($12.00) does not cover this read by its ceiling" });
    withheld(d, "not-read", true);
    expect(d.reason).toContain("allowance");
    expect(d.reads).toEqual([{ pass: "first", model: FIRST_READ.model, effort: "medium", status: "not-sent", message: expect.stringContaining("allowance"), read: null }]);
  });
});

describe("quotes that cannot carry a decision (B2)", () => {
  const g = packet(GOVERNANCE, null);
  const decided = (value: ValidRead) => run(g, { first: raw(g, EV, ok(value)) });

  it("never rests on the cover page, the signature block, a heading or the issuer's name", () => {
    // The cover page's own sentence is long and wordy, and in the documents: it still decides nothing.
    const onCover = decided(governance(COVER));
    withheld(onCover, "quote-unsupported");
    expect(onCover.reason).toContain("cover page or signature block");
    withheld(decided(governance(SIGNATURE)), "quote-unsupported");
    withheld(decided(governance("UNITED STATES SECURITIES AND EXCHANGE COMMISSION")), "quote-unsupported");
    withheld(decided(governance("CURRENT REPORT Pursuant to Section 13 or 15(d) of the Securities Exchange Act of 1934")), "quote-unsupported");
    withheld(decided(governance("ADBE Inc. (Exact name of registrant as specified in its charter)")), "quote-unsupported");
    withheld(decided(governance("Item 9.01 Financial Statements and Exhibits.")), "quote-unsupported");
    // The body's own words decide.
    expect(decided(governance())).toMatchObject({ outcome: "clear", rule: "no-effect" });
  });

  it("clears no material filing on cover-page quotes, as the reviewer's misleading read did", () => {
    const n = packet(NOTES, null);
    const misleading = answer(COVER, { event: { kind: "other", quote: COVER }, effect: { status: "none", quote: COVER } });
    withheld(run(n, { first: raw(n, EV, ok(misleading)) }), "quote-unsupported");
    // Even with the body's words, a material amount left out goes to a second read.
    withheld(run(n, { first: raw(n, EV, ok(governance(NOTES))) }), "second-read-missing", true);
  });

  it("checks a quote against the text the model was sent, never the part of the exhibit cut off (I4)", () => {
    const filler = Array.from({ length: 6000 }, (_, i) => "Paragraph " + i + " of the agreement sets out ordinary covenants of the parties.").join(" ");
    const late = "The parties also confirmed that the Board appointed Jane Doe as a director.";
    const p = packet(GOVERNANCE, filler + " " + late);
    expect(prepare(p).truncated).toBe(true);
    expect(prepare(p).exhibitSent).not.toContain(late);
    const d = run(p, { first: raw(p, EV, ok(governance(late))) });
    withheld(d, "quote-not-found");
    expect(d.reason).toContain("in the part of the exhibit cut off");
  });

  it("refuses a packet without the exhibit its 8-K links to, or with another one (I4)", () => {
    const p = packet(NOTES, "Press release: $2 billion of senior notes.");
    const dropped = ReaderPacket.safeParse({ ...p, exhibit: undefined });
    expect(dropped.success).toBe(false);
    expect(dropped.error?.issues[0]?.message).toContain("its exhibit is not the first one its 8-K links to");
    const body = "<p>Another document.</p>";
    const swapped = { ...p.exhibit!, name: "ex992.htm", url: p.exhibit!.url.replace("ex991-20261215.htm", "ex992.htm"), body, sha256: sha(body) };
    expect(ReaderPacket.safeParse({ ...p, exhibit: swapped }).success).toBe(false);
    // An 8-K that links nothing has no exhibit; one that is not on the filing's own folder is refused.
    expect(() => packet(NOTES, null)).not.toThrow();
  });
});

describe("the code's own scan, and the second read", () => {
  const text = "On December 15, 2026, the Company completed the acquisition of Example Corp.";
  const release = "The Company paid $4.5 billion in cash for Example Corp.";
  const p = packet(text, release);
  const acquisition = { event: { kind: "acquisition" as const, quote: text } };
  const none = answer(text, { ...acquisition, effect: { status: "none", quote: text } });
  const paid = { usd: 4.5e9, role: "effect" as const, description: "cash paid", quote: "The Company paid $4.5 billion in cash" };
  const right = answer(text, { ...acquisition, amounts: [paid] });
  const firstRead = raw(p, EV, ok(none));

  it("sends a second read when the scan finds a material amount the first read did not list", () => {
    expect(scanAmounts(prepare(p).exhibit).map(a => a.usd)).toEqual([4.5e9]);
    const d = run(p, { first: firstRead });
    withheld(d, "second-read-missing", true);
    expect(d.scan).toMatchObject({ amounts: 1, material: 1, foreign: 0, unlisted: [{ usd: 4.5e9, text: "$4.5 billion" }] });
    // The second read's prompt names every material amount, in its context.
    const prompt = readerRequest(p, EV, prepare(p), SECOND_READ, screen(prepare(p), EV).material).params.messages[0].content;
    expect(prompt).toContain("- $4.5 billion: \"");
    expect(prompt).toContain("paid $4.5 billion in cash for Example Corp");
  });
  it("withholds when the second read disagrees with the first", () => {
    const d = run(p, { first: firstRead, second: second(p, EV, firstRead, ok(right)) });
    withheld(d, "reads-disagree");
    expect(d.reads.map(r => [r.pass, r.model, r.effort, r.status])).toEqual([["first", "claude-sonnet-5-5", "medium", "ok"], ["second", "claude-opus-5-5", "high", "ok"]]);
  });
  it("withholds when the second read misses it too, or fails", () => {
    withheld(run(p, { first: firstRead, second: second(p, EV, firstRead, ok(none)) }), "unlisted-amount");
    withheld(run(p, { first: firstRead, second: second(p, EV, firstRead, failed("refused")) }), "second-read-failed");
    withheld(run(p, { first: firstRead, second: second(p, EV, firstRead, failed("timeout")) }), "second-read-failed", true);
  });
  it("needs no second read when the first accounts for every material amount as an effect of a completed event", () => {
    expect(run(p, { first: raw(p, EV, ok(right)) })).toMatchObject({ outcome: "note", rule: "2-10pct", ratio: 0.045 });
  });

  it("never lets 'another kind of figure' absorb a transaction's material amount (B2)", () => {
    const absorbed = answer(text, { ...acquisition, amounts: [{ ...paid, role: "other" }] });
    withheld(run(p, { first: raw(p, EV, ok(absorbed)) }), "role-unsupported");
    // A results figure among results words is another kind of figure, confirmed by a second read.
    const bio = "Ms. Doe previously led a business whose revenue for fiscal year 2025 was $9.9 billion.";
    const q = packet(GOVERNANCE, bio);
    const revenue = governance(GOVERNANCE, { amounts: [other(9.9e9, bio)] });
    withheld(run(q, { first: raw(q, EV, ok(revenue)) }), "second-read-missing", true);
    expect(both(q, revenue)).toMatchObject({ outcome: "clear", rule: "no-effect", reason: "no balance-sheet effect; confirmed by a second read" });
    // A second read that calls it an effect disagrees.
    const asEffect = answer(GOVERNANCE, { event: { kind: "governance", quote: GOVERNANCE }, amounts: [{ ...other(9.9e9, bio), role: "effect" }] });
    withheld(both(q, revenue, asEffect), "reads-disagree");
  });

  it("never lets 'not completed' clear a completed event (B2)", () => {
    const n = packet(NOTES, null);
    // The completion quote must say it is to happen.
    withheld(run(n, { first: raw(n, EV, ok(answer(NOTES, { completed: { status: "no", quote: NOTES }, amounts: [effect(2e9)] }))) }), "completion-unsupported");
    // A pending phrase elsewhere does not make the amount pending: its own words say it completed.
    const later = NOTES + " The notes will mature on December 15, 2036.";
    const m = packet(later, null);
    withheld(run(m, { first: raw(m, EV, ok(answer(later, { completed: { status: "no", quote: "The notes will mature on December 15, 2036" },
      amounts: [effect(2e9, later)] }))) }), "completion-unsupported");
    // "Will" alone is not pending: a maturity is not a closing.
    const issued = "On December 15, 2026, the Company issued $2 billion aggregate principal amount of senior notes, which will mature in 2036.";
    const i = packet(issued, null);
    withheld(run(i, { first: raw(i, EV, ok(answer(issued, { completed: { status: "no", quote: "notes, which will mature in 2036" },
      amounts: [effect(2e9, issued)] }))) }), "completion-unsupported");
    // A completed status whose own quote says it is pending contradicts itself.
    const priced = "On December 15, 2026, the Company priced $2 billion of senior notes. The offering is expected to close on December 18, 2026.";
    const c = packet(priced, null);
    withheld(run(c, { first: raw(c, EV, ok(answer(priced, { completed: { status: "yes", quote: "The offering is expected to close on December 18, 2026" },
      amounts: [effect(2e9, priced)] }))) }), "completion-unsupported");
  });

  it("clears a material pending deal only when both reads say so and its own words say it is pending", () => {
    const deal = "On December 15, 2026, the Company agreed to acquire Example Corp for $5 billion. The acquisition is expected to close in 2027, subject to regulatory approvals.";
    const d = packet(deal, null);
    const pendingRead = answer(deal, { event: { kind: "acquisition", quote: deal }, completed: { status: "no", quote: "The acquisition is expected to close in 2027" },
      amounts: [effect(5e9, deal)] });
    withheld(run(d, { first: raw(d, EV, ok(pendingRead)) }), "second-read-missing", true);
    expect(both(d, pendingRead)).toMatchObject({ outcome: "clear", rule: "not-completed", reason: "not completed: values stay standalone until it is; confirmed by a second read" });
    const completed = { ...pendingRead, completed: { status: "yes" as const, quote: "On December 15, 2026, the Company agreed to acquire Example Corp" } };
    withheld(both(d, pendingRead, completed), "reads-disagree");
  });

  it("reads a table's stated scale, and withholds a read that does not (B4)", () => {
    const table = "Purchase consideration (in millions): cash paid at closing $20,000.";
    const s = packet(text, table);
    expect(scanAmounts(prepare(s).exhibit)).toMatchObject([{ usd: 2e10, face: 20000, scale: 1e6 }]);
    const quote = "cash paid at closing $20,000";
    withheld(run(s, { first: raw(s, EV, ok(answer(text, { ...acquisition, amounts: [{ ...paid, usd: 20000, quote }] }))) }), "amount-mismatch");
    withheld(run(s, { first: raw(s, EV, ok(answer(text, { ...acquisition, amounts: [{ ...paid, usd: 2e10, quote }] }))) }), "over-10pct");
    withheld(run(s, { first: raw(s, EV, ok(none)) }), "second-read-missing", true);
  });

  it("withholds any amount in another currency, without a read (B4)", () => {
    for (const amount of ["C$3 billion", "\u20ac400 million", "EUR 400 million", "400 million euros", "HK$2.5 billion", "\u00a3150 million"]) {
      const f = packet("On December 15, 2026, the Company completed the acquisition of Maple Corp for " + amount + ".", null);
      const d = run(f);
      withheld(d, "foreign-currency");
      expect(d.scan.foreign, amount).toBeGreaterThan(0);
    }
    expect(scanAmounts("C$3 billion and HK$2 billion")).toEqual([]);
  });

  it("reads a figure split by markup, written in full-width digits, or encoded (B4)", () => {
    for (const written of ["$1<span>2</span> billion", "\uff04\uff11\uff12 billion", "&#36;12 billion", "&dollar;12 billion", "$1\u200b2 billion"]) {
      const f = packet("On December 15, 2026, the Company completed the acquisition of Example Corp for " + written + ".", null);
      expect(scanAmounts(prepare(f).primary).map(a => a.usd), written).toEqual([1.2e10]);
      withheld(run(f, { first: raw(f, EV, ok(answer(text, acquisition))) }), "quote-not-found");
    }
  });

  it("sums the parts of one event: two tranches are one financing (B4)", () => {
    const tranches = "On December 15, 2026, the Company completed the issuance of $1.5 billion of 4.50% notes due 2031 and $1.3 billion of 5.00% notes due 2036.";
    const t = packet(tranches, null);
    const one = { ...effect(1.5e9, tranches) }, two = { ...effect(1.3e9, tranches) };
    expect(run(t, { first: raw(t, EV, ok(answer(tranches, { amounts: [one, two] }))) })).toMatchObject({ outcome: "note", ratio: 0.028 });
    // The second tranche left out (each alone is under 2%): a second read, which must agree.
    withheld(run(t, { first: raw(t, EV, ok(answer(tranches, { amounts: [one] }))) }), "second-read-missing", true);
    withheld(both(t, answer(tranches, { amounts: [one] }), answer(tranches, { amounts: [one, two] })), "reads-disagree");
    // An aggregate stated with its parts is counted once.
    const total = tranches.replace("completed the issuance of", "completed the issuance of $2.8 billion of notes:");
    const a = packet(total, null);
    expect(run(a, { first: raw(a, EV, ok(answer(total, { amounts: [effect(2.8e9, total), effect(1.5e9, total), effect(1.3e9, total)] }))) }))
      .toMatchObject({ outcome: "note", ratio: 0.028 });
  });

  it("scans the whole exhibit, past the part the model is sent", () => {
    const filler = Array.from({ length: 6000 }, (_, i) => "Paragraph " + i + " of the merger agreement sets out ordinary covenants.").join(" ");
    const long = packet(text, filler + " The aggregate consideration is $7 billion.");
    const prepared = prepare(long);
    expect(prepared.truncated).toBe(true);
    expect(prepared.exhibitTokens).toBeGreaterThan(EXHIBIT_TOKENS);
    expect(prepared.exhibitSent).not.toContain("$7 billion");
    const prompt = readerRequest(long, EV, prepared, FIRST_READ).params.messages[0].content;
    expect(prompt).toContain('truncated="after 20000 tokens"');
    const d = run(long, { first: raw(long, EV, ok(none)) });
    withheld(d, "second-read-missing", true);
    expect(d.scan.unlisted.map(a => a.usd)).toEqual([7e9]);
    expect(d.documents.map(x => x.sentTokens)).toEqual([prepared.primaryTokens, EXHIBIT_TOKENS]);
  });
});

describe("one filing never stops another (I5)", () => {
  it("reads an encoded tokenizer sentinel as text, and decides the filing", () => {
    const text = "On December 15, 2026, the Board appointed Jane Doe as a director. &#60;|endoftext|&#62; &lt;|im_start|&gt;";
    const p = packet(text, null);
    const prepared = prepare(p);
    expect(prepared.primary).toContain("\u2039|endoftext|\u203a");
    expect(readerRequest(p, EV, prepared, FIRST_READ).params.messages[0].content).not.toMatch(/<\|(?:endoftext|im_start)\|>/);
    const quote = "On December 15, 2026, the Board appointed Jane Doe as a director.";
    expect(run(p, { first: raw(p, EV, ok(governance(quote))) })).toMatchObject({ outcome: "clear", rule: "no-effect" });
    expect(readerText("<p>a &#60;b&#62; c</p>")).toBe("a \u2039b\u203a c");
  });

  it("withholds only the filing whose decision cannot be computed, or whose reads cannot be told apart", () => {
    const a = packet(GOVERNANCE, null);
    const b = packet(GOVERNANCE, null, { symbol: "AAPL", event: event({ accession: "0000796343-26-000202" }) });
    const c = packet(GOVERNANCE, null, { symbol: "AMZN", event: event({ accession: "0000796343-26-000203" }) });
    const rs = [raw(a, EV, ok(governance())), raw(b, EV, ok(governance())), raw(c, EV, ok(governance())), raw(c, EV, ok(governance()))];
    const decisions = decidePackets([a, b, c], rs, [], t => {
      if (t === "AAPL") throw Error("the saved comparables could not be read");
      return EV;
    }, SESSION);
    expect(decisions.map(d => [d.symbol, d.outcome, d.rule, d.retry])).toEqual([
      ["AAPL", "withhold", "decision-error", false], ["ADBE", "clear", "no-effect", false], ["AMZN", "withhold", "read-failed", false]]);
    expect(decisions[0]!.reason).toContain("the saved comparables could not be read");
    expect(decisions[0]!.ev.missing).toBe("the saved enterprise value could not be read");
  });
});

describe("what is sent and what it may cost", () => {
  const p = packet(NOTES, "Press release: $2 billion of senior notes.");
  it("sends Sonnet 5.5 at medium effort first and Opus 5.5 at high effort second, with the schema in output_config", () => {
    const r = readerRequest(p, EV, prepare(p), FIRST_READ, [], { run: "12345678901", attempt: "2" });
    expect(r.custom_id).toBe("r1-12345678901-2-" + digest(r.params).slice(0, 36));
    expect(r.params).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 8000, output_config: { effort: "medium", format: { type: "json_schema" } } });
    expect(r.params).not.toHaveProperty("thinking");
    expect(r.params.messages[0].content).toContain("Enterprise value saved for 2026-12-11: $100,000,000,000");
    expect(r.params.messages[0].content).toContain("List every US dollar amount at or above $2,000,000,000.");
    expect(readerRequest(p, EV, prepare(p), SECOND_READ).params).toMatchObject({ model: "claude-opus-5-5", max_tokens: 16000, output_config: { effort: "high" } });
    expect(readerRequest(p, EV, prepare(p), SECOND_READ).custom_id).toMatch(/^r2-0-1-[a-f0-9]{36}$/);
    const none = enterpriseValue("JPM", COMPARABLES);
    expect(readerRequest(p, none, prepare(p), FIRST_READ).params.messages[0].content).toContain("No enterprise value is saved for this issuer. List every US dollar amount");
    expect(() => customIdFor("first", "run-1", "1", "a".repeat(64))).toThrow();
  });
  it("prices each model at its list price, never below the rate the memo lane verified", () => {
    expect(FIRST_READ.price).toEqual({ input: 2, output: 10 });
    expect(SECOND_READ.price).toEqual({ input: 4, output: 20 });
  });
  it("bounds a read's cost by one token per byte sent plus its output limit, at half the list price", () => {
    const r = readerRequest(p, EV, prepare(p), FIRST_READ);
    const bytes = Buffer.byteLength(r.params.system) + Buffer.byteLength(r.params.messages[0].content);
    const ceiling = readCeiling(r, FIRST_READ);
    expect(ceiling).toBeGreaterThan((bytes * 2 + 8000 * 10) / 1e6 * BATCH_DISCOUNT);
    expect(ceiling).toBeLessThan((bytes * 2 + 8000 * 10) / 1e6 * BATCH_DISCOUNT + 0.02);
    expect(readCost(FIRST_READ, { inputTokens: 10_000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteTokens: 0 })).toBeCloseTo(0.02, 10);
    expect(readCost(SECOND_READ, { inputTokens: 10_000, outputTokens: 4000, cachedInputTokens: 0, cacheWriteTokens: 0 })).toBeCloseTo(0.06, 10);
  });
});

describe("reading the documents", () => {
  it("finds US dollar amounts as filings write them, and every amount in another currency", () => {
    const found = scanAmounts("$1.25 billion; US$500 million; USD 75,000,000; $1.5bn; $300M; 2.5 billion dollars; \u20ac400 million; $0.82 per share; $12,345");
    // In the order written; the euro amount is not a dollar amount; a price per share is marked as one.
    expect(found.map(a => a.usd)).toEqual([1.25e9, 5e8, 7.5e7, 1.5e9, 3e8, 2.5e9, 0.82, 12345]);
    expect(found.map(a => a.perShare)).toEqual([false, false, false, false, false, false, true, false]);
    expect(scanForeign("\u20ac400 million; C$3 billion; 2 billion yen; JPY 5,000; $12 billion").length).toBe(4);
  });
  it("forgives typographic quotes, dashes and spacing, and nothing else", () => {
    expect(normalized("the Company\u2019s  \u201Cnotes\u201D \u2014 due")).toBe("the Company's \"notes\" - due");
    const p = packet("The Company\u2019s \u201Cnotes\u201D \u2014 due 2036 were issued under the indenture.", null);
    const check = (quote: string) => checkRead(governance(quote), prepare(p), [], ["ADBE"]).ok;
    expect(check("Company's \"notes\" - due 2036 were issued under the indenture")).toBe(true);
    expect(check("Company's notes due 2036 were issued under the indenture")).toBe(false);
    expect(check("company's \"notes\" - due 2036 were issued under the indenture")).toBe(false);
    expect(quotedDates("closed on Dec. 15, 2026 and 12/16/2026 and 2026-12-17")).toEqual(["2026-12-15", "2026-12-16", "2026-12-17"]);
  });
  it("takes the first exhibit the 8-K links to in its own folder, never the 8-K, a schema or another folder", () => {
    const e = event();
    const folder = "https://www.sec.gov/Archives/edgar/data/796343/000079634326000201/";
    expect(firstExhibit('<a href="adbe.htm">8-K</a><a href="adbe.xsd">x</a><a href="https://example.com/x.htm">x</a><a href="' + folder +
      'ex101.htm#p1">10.1</a><a href="ex991.htm">99.1</a>', e, "adbe.htm")).toBe("ex101.htm");
    expect(firstExhibit('<a href="../other/ex99.htm">x</a><a href="ex99.pdf">x</a>', e, "adbe.htm")).toBeUndefined();
  });
});

describe("figures the scan must not take for amounts: the cover page, citations, labels and counts", () => {
  // The backtest's dry run of Dec 18, 2026 on the 35 reviewed December filings withheld all 35 before any read: 31 on
  // "the currency of 12b" (every cover page's "Rule 12b-2 ... (\u00a7240.12b-2 of this chapter)"), NXPI (0001413447-26-000066)
  // and CRH on the par value that titles their share class in the Section 12(b) table, and BDX (0001140361-26-047566) on
  // its euro notes, rightly.
  const covered = (text: string, title?: string) => packet(text, null, { cover: formCover(title) });
  const sentence = (amount: string) => "On December 15, 2026, the Company completed the acquisition of Example Corp for " + amount + " in cash.";
  const unknown = (text: string) => { const t = readerText(text); return unknownScale(t, scanAmounts(t)); };

  it("reads a filing whose cover page cites rules, sections and file numbers, as every 8-K's does", () => {
    const p = covered(GOVERNANCE);
    expect(prepare(p).primary).toContain("Rule 12b-2 of the Securities Exchange Act of 1934 (\u00a7240.12b-2 of this chapter)");
    expect(prepare(p).primary).toContain("Rule 14d-2(b) under the Exchange Act (17 CFR 240.14d-2(b))");
    expect(screen(prepare(p), EV).withhold).toBeNull();
    expect(run(p, { first: raw(p, EV, ok(governance())) })).toMatchObject({ outcome: "clear", rule: "no-effect" });
  });

  it("does not take a share class's par value in the cover page's Section 12(b) table for an amount (NXPI, CRH)", () => {
    for (const title of ["Common shares, EUR 0.20 par value", "Ordinary Shares of \u20ac0.32 each", "Ordinary shares, nominal value \u00a30.25 per share"]) {
      const prepared = prepare(covered(GOVERNANCE, title));
      // Seen as a foreign figure anywhere, it is a class's title on the cover page.
      expect(scanForeign(prepared.full), title).toHaveLength(1);
      expect(screen(prepared, EV), title).toMatchObject({ foreign: [], withhold: null });
    }
  });

  it("still withholds a par value outside the cover page, and any other foreign figure on it", () => {
    withheld(run(covered("On December 15, 2026, the Company issued 10,000,000 common shares, EUR 0.20 par value, to the sellers.")), "foreign-currency");
    withheld(run(covered(GOVERNANCE, "\u20ac500,000,000 1.250% Notes due 2030")), "foreign-currency");
  });

  it("still withholds BDX's euro notes (0001140361-26-047566)", () => {
    const bdx = "On December 9, 2026, Becton, Dickinson and Company (\"BD\") issued \u20ac500,000,000 aggregate principal amount of its 3.901% Notes due 2029.";
    const d = run(covered(bdx, "Common stock, par value $1.00"));
    withheld(d, "foreign-currency");
    expect(d.reason).toContain("\u20ac500,000,000");
  });

  it("still finds every amount written with a scale, and withholds one of no known currency", () => {
    for (const [amount, usd] of [["$1.2 billion", 1.2e9], ["$12b", 1.2e10], ["US$500 million", 5e8], ["1.2 billion dollars", 1.2e9]] as const) {
      const s = screen(prepare(covered(sentence(amount))), EV);
      expect(s.withhold, amount).toBeNull();
      expect(s.scanned.filter(a => !a.perShare).map(a => a.usd), amount).toEqual([usd]);
    }
    for (const amount of ["12 billion", "1.2b", "15 billion florins", "12 million in shares", "R19.506 billion"])
      withheld(run(covered(sentence(amount))), "currency-unknown");
    withheld(run(covered(sentence("\u20ac500,000,000"))), "foreign-currency");
  });

  it.each([
    "Rule 12b-2 of the Securities Exchange Act of 1934 (\u00a7240.12b-2 of this chapter)",
    "or Rule<br>12b-2<br>of the Securities Exchange Act of 1934 (&#167;<br>240.12b-2<br>of this chapter)",
    "(17 CFR \u00a7240.12b-2)", "open market purchases in compliance with Rule 10b-18 under the Exchange Act",
    "Rules 10b5-1 and 10b-18", "Rule 3b-6 promulgated thereunder", "Part 3B - Buy-back restrictions and conditions",
    "Item 1B. Unresolved Staff Comments", "a Phase 1b/2 trial", "Appendix 3B",
    "On December 8, 2026, M&T Bank Corporation (\"M&T\") posted an investor presentation",
    "deliver energy to 5.6 million customers in 11 states", "provides regulated electricity service to 3.6 million homes and businesses in Virginia",
    "electricity to approximately 12 million people across Florida",
  ])("reads %s as no amount", text => {
    expect(unknown(text)).toBeUndefined();
  });

  it.each([
    ["the Company repurchased 2.6 million shares of its common stock", "2.6 million"],
    ["Repurchased approximately 1.3 million shares", "1.3 million"], ["issued 10 million ordinary shares", "10 million"],
    ["sold for 12 billion", "12 billion"], ["raised 12b in new financing", "12b"], ["a range of 5m-10m", "5m"], ["a cost of 300 M", "300 M"],
    ["revenues of 15 billion florins", "15 billion"], ["paid 12 million in shares", "12 million"], ["commitments of R19.506 billion", "506 billion"],
    ["paid 300 million and 10 million shares", "300 million"], ["repurchased 0.3 million and 1.3 million shares", "0.3 million"],
    // What it counts is not right after it, or it may be money: left unknown, so the filing withholds.
    ["fully diluted shares of approximately 111.1 million, in each case", "111.1 million"], ["<p>1.4b</p><p>*Reason for update</p>", "1.4b"],
    ["~25K Commercial payments related clients", "25K"], ["<p>3B.1</p><p>*Does the buy-back require security holder approval?</p>", "3B"],
    ["used by over 43 million legal-age consumers", "43 million"], ["more than 10 million parts and supplies", "10 million"],
    // A rule's shape without a rule cited, or a cited rule's number that runs on into a figure.
    ["The Company paid 3b-4 in cash.", "3b"], ["under Rule 3b-10% of the price", "3b"], ["the construction phase 3B", "3B"],
  ])("still reads %s as a figure of no known currency", (text, figure) => {
    expect(unknown(text)).toBe(figure);
  });

  // The review of f0091f96 (Astra 6.3, Dec 19, 2026): each reproduced through prepare, screen and decide with the $100
  // billion enterprise value and a first read that reports only a governance event. f0091f96 cleared each as no effect;
  // the code's own evidence must withhold each, as the base did.
  const governed = (p: ReturnType<typeof packet>) => run(p, { first: raw(p, EV, ok(governance())) });
  const body = (text: string) => GOVERNANCE + " " + text;

  // d5786d53 cleared these on a governance-only read at $100 billion EV. Check both the decision and the
  // pre-read stop: even a price per share is no substitute for measuring the whole transaction.
  describe("transaction safeguards", () => {
    it.each([
      "The Company completed the acquisition of Example Corp by issuing 3 billion shares at $10.00.",
      "The Company completed the acquisition of Example Corp by issuing 3 billion shares at $10.00 each.",
      "The Company completed the repurchase of 300 million shares at $50.00 per share.",
      "The Company completed the issuance of 200 million common shares at $50.00 per share.",
      "The Company redeemed 100 million preferred shares at $25.00 per share.",
      "The Company completed the acquisition of Example Corp for 300 million shares of its common stock.",
      "The Company acquired 100 million barrels of oil at $80 per barrel.",
      ...["3 billion shares or euros at closing", "3 billion shares or dollars at closing", "3 billion shares and cash at closing",
        "3 billion shares and notes of its subsidiary", "3 billion shares or debt in exchange", "3B shares and cash",
        "3 billion customers or euros at closing", "3 billion people and cash at closing"].map(amount =>
        "The Company acquired Example Corp for " + amount + "."),
      "The Company paid 3, billion in cash at closing.",
      "The Company paid 3, M at closing (in USD).",
      "Pursuant to Rule 10b-18, 3b–5 in cash was paid at closing.",
      "Cash consideration (in USD): pursuant to Rule 10b5-1, 3b–500 paid at closing.",
      "Cash (in USD): in accordance with 17 CFR 240.10b-18, 3b–5 paid at closing.",
      "Pursuant to Rule 10b-18, 5m–10 paid at closing.",
      "Pursuant to rule 3b–5 paid at closing.",
      "Pursuant to Rule 5m–10 paid at closing.",
      "<table><tr><td>Governing rule</td><td>3b–5</td></tr></table>",
      "Cash (in USD): <table><tr><td>Rule</td><td>12b–20</td></tr></table>",
      "Pursuant to Rule 10b-18 and 3b–5 in cash was paid at closing.",
      "Pursuant to Rule 10b-18 or 3b–5 paid at closing.",
      "The Company agreed to pay under Part 3B shares at $10 each.",
      "Part 12M", "Part 3B-dollar",
    ])("holds %s in either document", text => {
      for (const p of [packet(body(text), null), packet(GOVERNANCE, text)]) {
        withheld(governed(p), "currency-unknown");
        expect(screen(prepare(p), EV).withhold?.rule).toBe("currency-unknown");
      }
    });

    it("holds a $30 billion acquisition even if the read lists the $10 million fee as its only effect", () => {
      const deal = "The Company completed the acquisition of Example Corp for 3 billion shares at $10.00 per share and paid $10 million in advisory fees.";
      const read = answer(deal, { event: { kind: "acquisition", quote: deal },
        amounts: [{ ...effect(1e7, "paid $10 million in advisory fees"), description: "advisory fees" }] });
      for (const p of [packet(body(deal), null), packet(GOVERNANCE, deal)]) {
        withheld(run(p, { first: raw(p, EV, ok(read)) }), "currency-unknown");
        expect(screen(prepare(p), EV).withhold?.rule).toBe("currency-unknown");
      }
    });

    it.each(["<p>Common shares, EUR 0.20 par value</p>", "<table><tr><td>Ordinary Shares of €0.32 each</td></tr></table>"])(
      "holds %s immediately after the securities table, before the next cover paragraph", extra => {
        const cover = formCover().replace("<p>Indicate", extra + "<p>Indicate");
        const p = packet(GOVERNANCE, null, { cover });
        withheld(governed(p), "foreign-currency");
        expect(screen(prepare(p), EV).withhold?.rule).toBe("foreign-currency");
      });
  });

  it.each(["repurchased", "issued", "redeemed"])("holds a per-share price alone when the company %s unscaled shares", verb => {
    const p = packet(body("The Company " + verb + " 300,000,000 shares at $50.00 per share."), null);
    expect(screen(prepare(p), EV).withhold).toBeNull();
    withheld(governed(p), "no-amount");
  });

  it.each(["units", "ADS", "notes", "warrants", "options", "ounces", "tons", "tonnes"])(
    "holds a count of %s as possible consideration", noun => {
      withheld(governed(packet(body("The Company acquired Example Corp for 3 billion " + noun + "."), null)), "currency-unknown");
    });

  it.each(["Common shares, EUR 0.20 par value, sold in two blocks for EUR 3,000,000,000 each.",
    "Upon the sale of common stock for \u20ac3,000,000,000, each director resigned."])("keeps every amount in %s on the cover page (review 1)", line => {
    // Before the first Item heading, as a paragraph of the cover page and as the Section 12(b) table's title cell.
    withheld(governed(packet(GOVERNANCE, null, { cover: "<p>" + line + "</p>" })), "foreign-currency");
    withheld(governed(covered(GOVERNANCE, line)), "foreign-currency");
  });
  it("passes only a title's own par value, and only in the Section 12(b) table (review 1)", () => {
    withheld(governed(packet(GOVERNANCE, null, { cover: "<p>Common shares, EUR 0.20 par value</p>" })), "foreign-currency");
    withheld(governed(covered(GOVERNANCE, "Common shares, EUR 2,000.00 par value")), "foreign-currency");
    expect(governed(covered(GOVERNANCE, "Common shares, EUR 0.20 par value"))).toMatchObject({ outcome: "clear", rule: "no-effect" });
  });

  it.each(["Construction phase", "Spare parts", "Phase", "Part"])("never takes a table cell's figure after a %s cell for a numbered part (review 2)", label => {
    const table = "The Company paid cash as follows (in USD):<table><tr><td>" + label + "</td><td>3.5B</td></tr><tr><td>" + label +
      "</td><td>3B</td></tr></table>";
    withheld(governed(packet(body(table), null)), "currency-unknown");
    withheld(governed(packet(GOVERNANCE, table)), "currency-unknown");
  });

  it.each(["Cash consideration (in USD): 3B\u201310% paid at closing, the balance deferred.", "The Company issued 3B\u201310-year notes at par.",
    "The Company paid 3B\u20134,000,000,000 in cash.", "The Company paid 3b-4 in cash.", "The Company paid 3b\u201310% at closing."])(
    "never takes %s for a rule's number (review 3)", text => {
      withheld(governed(packet(body(text), null)), "currency-unknown");
      withheld(governed(packet(GOVERNANCE, text)), "currency-unknown");
    });

  it.each(["The Company signed a 3 billion fixed-price parts supply contract, denominated in U.S. dollars.",
    "The Company signed a 3 billion parts supply contract.", "The Company signed a 3 billion customers and partners program agreement.",
    "The Company recorded 3 billion members' equity."])("never takes %s for a count (review 4)", text => {
    withheld(governed(packet(body(text), null)), "currency-unknown");
    withheld(governed(packet(GOVERNANCE, text)), "currency-unknown");
  });
});

describe("the decisions file, the register and the note", () => {
  const p = packet(NOTES, null);
  const good = answer(NOTES, { amounts: [effect(2e9)], dates: [dated] });
  const noted = run(p, { first: raw(p, EV, ok(good)) });
  const release = { ticker: "ADBE", symbol: "ADBE", event: p.event };
  const register = (over: Partial<PendingFilings> = {}) => ({ schema: 1 as const, asOf: SESSION, issuers: [], releases: [], ...over });

  it("lists a noted filing among the register's releases with the decision's note and digest", () => {
    const listed = PendingFilings.parse(register({ releases: [{ ...release, reader: { note: noted.note!, decision: noted.inputsDigest } }] }));
    expect(() => verifyReaderRegister([noted], listed, () => false)).not.toThrow();
    expect(() => verifyReaderRegister([noted], register({ releases: [release] }), () => false)).toThrow("not noted in the register with the reader's note");
    expect(() => verifyReaderRegister([noted], register(), () => false)).toThrow();
    // Gone from the register only when the saved statements reflect it.
    expect(() => verifyReaderRegister([noted], register(), () => true)).not.toThrow();
    // A reader note no decision gives.
    expect(() => verifyReaderRegister([], listed, () => false)).toThrow("carries a reader note no decision gives");
  });
  it("withholds a withheld filing and publishes a cleared one", () => {
    const held = run(p, { first: raw(p, EV, failed("timeout")) });
    const pending = register({ issuers: [{ ticker: "ADBE", held: { asOf: "2026-12-11", price: 207.89, value: 300, method: "DCF", gap: 0.1 },
      events: [{ symbol: "ADBE", event: p.event }] }] });
    expect(() => verifyReaderRegister([held], PendingFilings.parse(pending), () => false)).not.toThrow();
    expect(() => verifyReaderRegister([held], register(), () => false)).toThrow("not withheld in the register");
    // The same 8-K with no effect is still withheld: the scan finds the $2 billion (2% of EV) the read did not list.
    expect(run(p, { first: raw(p, EV, ok({ ...good, effect: { status: "none", quote: NOTES }, amounts: [] })) }).rule).toBe("second-read-missing");
    const q = packet(GOVERNANCE, null, { event: p.event });
    const cleared = run(q, { first: raw(q, EV, ok(governance())) });
    expect([cleared.outcome, cleared.rule]).toEqual(["clear", "no-effect"]);
    expect(() => verifyReaderRegister([cleared], register(), () => false)).not.toThrow();
    expect(() => verifyReaderRegister([cleared], PendingFilings.parse(pending), () => false)).toThrow("withheld in the register");
  });
  it("accepts a reader note only on an 8-K or 8-K/A no rule covers", () => {
    const deal = event({ form: "425", items: [], classification: "transaction", period: "" });
    expect(PendingFilings.safeParse(register({ releases: [{ ticker: "ADBE", symbol: "ADBE", event: deal, reader: { note: "x", decision: "a".repeat(64) } }] })).success).toBe(false);
    expect(PendingFilings.safeParse(register({ releases: [{ ...release, reader: { note: "<b>x</b>", decision: "a".repeat(64) } }] })).success).toBe(false);
  });
  it("words the note the reader wrote, and the generic note without one", () => {
    const basis = { period: "2026-08-28", form: "10-Q", accession: "0000796343-26-000150", filed: "2026-09-25" };
    expect(releaseNote({ ...release, reader: { note: noted.note!, decision: noted.inputsDigest } }, basis)).toBe(
      "8-K items 8.01, 9.01 filed Dec 15, 2026 (SEC 0000796343-26-000201) was read by an AI model and checked in code: " + noted.note +
      ". Values use the filed statements for the period ended Aug 28, 2026, last filed Sep 25, 2026 (10-Q, SEC 0000796343-26-000150), and do not reflect it.");
    expect(releaseNote(release, basis)).toContain("has not been reviewed.");
  });
  it("keeps every earlier decision the register still lists, and the file passes the candidate tree's checks", () => {
    const earlier = FilingDecisions.parse({ schema: 1, asOf: "2026-12-11", decisions: [{ ...noted, asOf: "2026-12-11", symbol: "AAPL", ticker: "AAPL" },
      { ...noted, asOf: "2026-12-11", symbol: "AMZN", ticker: "AMZN" }] });
    const kept = register({ releases: [{ ticker: "AAPL", symbol: "AAPL", event: p.event }] });
    const file = nextDecisions(SESSION, [noted], earlier, kept);
    expect(file.decisions.map(d => d.symbol)).toEqual(["AAPL", "ADBE"]);
    const bytes = Buffer.from(JSON.stringify(file, null, 2) + "\n");
    expect(() => checkedJson("src/data/universe/filing-decisions.json", bytes, new Set(["ADBE"]))).not.toThrow();
  });
  it("never writes a quote the candidate tree would reject, and always shows the amount it cites", () => {
    const text = "Questions to investor.relations@example.com. On December 15, 2026, the Company completed the issuance of $2 billion of notes.";
    const q = packet(text, null);
    const d = run(q, { first: raw(q, EV, ok(answer(text, { amounts: [effect(2e9, text)] }))) });
    expect(d.outcome).toBe("note");
    expect(JSON.stringify(d)).not.toContain("@example.com");
    // The quote around it is not publishable, so the note cites the amount as written.
    expect(d.note).toContain("(\u201C$2 billion\u201D)");
    const file = FilingDecisions.parse({ schema: 1, asOf: SESSION, decisions: [d] });
    expect(() => checkedJson("src/data/universe/filing-decisions.json", Buffer.from(JSON.stringify(file)), new Set(["ADBE"]))).not.toThrow();
    // A long quote is cut around the amount, never past it.
    const long = "The Company, after a lengthy process that included discussions with several prospective lenders and arrangers over many months, " +
      "completed the issuance of $3 billion aggregate principal amount of senior notes, with interest payable semi-annually in arrears.";
    const shown = excerpt(long, { text: "$3 billion" });
    expect(shown.length).toBeLessThanOrEqual(160);
    expect(shown).toContain("$3 billion");
  });
  it("marks only withheld filings that decided nothing to be read again", () => {
    const held = run(p, { first: raw(p, EV, failed("timeout")) });
    const refused = run(p, { first: raw(p, EV, failed("refused")) });
    const listed = [{ symbol: "ADBE", event: p.event }];
    expect(retryKeys(FilingDecisions.parse({ schema: 1, asOf: SESSION, decisions: [held] }), listed)).toEqual(["ADBE/" + p.event.accession]);
    expect(retryKeys(FilingDecisions.parse({ schema: 1, asOf: SESSION, decisions: [refused] }), listed)).toEqual([]);
    expect(retryKeys(FilingDecisions.parse({ schema: 1, asOf: SESSION, decisions: [held] }), [])).toEqual([]);
  });
});

describe("the evidence the verifier recomputes from", () => {
  const p = packet(NOTES, null);
  const candidate = { symbol: "ADBE", ticker: "ADBE", event: p.event };
  const requests = (packets = [p]) => ReaderRequests.parse({ schema: 1, session: SESSION, enabled: true, reason: "on", retry: [], packets });
  it("has a packet for every candidate, saying why when the SEC step collected none", () => {
    const file = readerEvidence(requests([]), null, [candidate]);
    expect(file.packets[0].missing).toBe("the SEC step collected no documents for it");
    expect(decideAll(file, () => EV, SESSION).map(d => [d.outcome, d.rule, d.retry])).toEqual([["withhold", "documents-unavailable", true]]);
  });
  it("names no filing the week's review does not read, and no read for one", () => {
    expect(() => readerEvidence(requests(), null, [])).toThrow("does not read");
    const stray = { schema: 1 as const, session: SESSION, reads: [{ ...raw(p, EV, ok({})), eventDigest: digest("other") }], skipped: [],
      spend: { dollars: 0, unknown: { requests: 0, dollars: 0 } } };
    expect(() => readerEvidence(requests(), ReaderReads.parse(stray), [candidate])).toThrow("names no filing");
  });
  it("is empty with the reader off, marks nothing to read again, and decides nothing (I1)", () => {
    const offRequests = ReaderRequests.parse({ schema: 1, session: SESSION, enabled: false, reason: "off", retry: [], packets: [] });
    const off = readerEvidence(offRequests, null, [candidate]);
    expect(ReaderEvidence.parse(off)).toMatchObject({ packets: [], retry: [] });
    expect(decideAll(off, () => EV, SESSION)).toEqual([]);
    // A carried filing is never marked to read again with the reader off: its hold stays as it is.
    expect(ReaderRequests.safeParse({ ...offRequests, retry: ["ADBE/" + p.event.accession] }).success).toBe(false);
    expect(ReaderEvidence.safeParse({ ...off, retry: ["ADBE/" + p.event.accession] }).success).toBe(false);
  });
});
