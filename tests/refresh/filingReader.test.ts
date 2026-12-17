// The AI filing reader's code checks and fixed table (scripts/refresh/filingReader.ts, plan Q1), offline: every answer
// is a fixture (tests/helpers/filingReader.ts), bound to the exact request the stage recomputes. Each failure path leaves
// the issuer withheld; the table's bounds are exact; enterprise value is the saved comparables', traced, never zero.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { digest } from "@/data/contentDigest";
import { releaseNote } from "@/data/universe/filingHolds";
import {
  BATCH_DISCOUNT, checkRead, decide, decideAll, enterpriseValue, EXHIBIT_TOKENS, FilingDecisions, firstExhibit, FIRST_READ, nextDecisions,
  normalized, prepare, quotedDates, readCeiling, readCost, ReaderEvidence, readerEvidence, ReaderReads, readerRequest, ReaderRequests,
  retryKeys, scanAmounts, SECOND_READ, table, verifyReaderRegister, type FilingDecision, type RawRead,
} from "../../scripts/refresh/filingReader";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import { checkedJson } from "../../scripts/refresh/tree";
import { answer, COMPARABLES, event, failed, ok, packet, raw, second, SESSION } from "../helpers/filingReader";

const EV = enterpriseValue("ADBE", COMPARABLES);
const run = (p = packet(NOTES, null), reads: Partial<Record<"first" | "second", RawRead>> = {}, skipped: Partial<Record<"first" | "second", string>> = {},
  ev = EV) => decide({ packet: p, ev, asOf: SESSION, reads, skipped });
const NOTES = "On December 15, 2026, the Company completed the issuance of $2 billion aggregate principal amount of 5.25% senior notes due 2036.";
const effect = (usd: number, quote = NOTES) => ({ usd, role: "effect" as const, description: "senior notes issued", quote });
const dated = { date: "2026-12-15", description: "issuance", quote: "On December 15, 2026, the Company completed" };
const withheld = (d: FilingDecision, rule: FilingDecision["rule"], retry = false) => {
  expect([d.outcome, d.rule, d.retry, d.note], d.reason).toEqual(["withhold", rule, retry, null]);
};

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

describe("the fixed table, at its bounds", () => {
  const at = (amount: string, usd: number, ticker = "ADBE") => {
    const text = "On December 15, 2026, the Company completed the issuance of " + amount + " aggregate principal amount of senior notes.";
    const p = packet(text, null, { symbol: ticker });
    const ev = enterpriseValue(ticker, COMPARABLES);
    return run(p, { first: raw(p, ev, ok(answer(text, { amounts: [effect(usd, text)], dates: [{ ...dated, quote: text }] }))) }, {}, ev);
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

  it("withholds a completed effect when no enterprise value is saved", () => {
    const d = at("$5 million", 5e6, "BA");
    withheld(d, "ev-missing");
    expect(d.ev.missing).toMatch(/exclude BA/);
  });

  it("clears no effect and an event not yet completed, and withholds anything unclear or inconsistent", () => {
    const quote = NOTES;
    expect(table(answer(quote, { effect: { status: "none", quote } }), EV)).toMatchObject({ outcome: "clear", rule: "no-effect" });
    expect(table(answer(quote, { completed: { status: "no", quote }, amounts: [effect(2e10)] }), EV)).toMatchObject({ outcome: "clear", rule: "not-completed" });
    expect(table(answer(quote, { completed: { status: "unclear", quote } }), EV)).toMatchObject({ outcome: "withhold", rule: "unclear" });
    expect(table(answer(quote, { effect: { status: "unclear", quote } }), EV)).toMatchObject({ outcome: "withhold", rule: "unclear" });
    expect(table(answer(quote, { effect: { status: "none", quote }, amounts: [effect(2e9)] }), EV)).toMatchObject({ outcome: "withhold", rule: "inconsistent" });
    expect(table(answer(quote), EV)).toMatchObject({ outcome: "withhold", rule: "no-amount" });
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
  it("a refusal, and an invalid request, are not read again", () => {
    withheld(first(failed("refused", "The model declined to read this filing")), "read-failed");
    withheld(first(failed("invalid-request")), "read-failed");
    withheld(first(failed("truncated")), "read-failed");
  });
  it("a timeout, an expired batch, an error or a canceled request is read again next week", () => {
    for (const kind of ["timeout", "expired", "errored", "canceled", "auth"] as const) withheld(first(failed(kind), { usage: null }), "read-failed", true);
  });
  it("a malformed row: a read that does not answer this filing's request, or a reads file that does not parse", () => {
    // Recorded for another prompt (here, one built against another enterprise value): it stands for nothing sent here.
    const other = raw(p, enterpriseValue("ADBE", { ...COMPARABLES, companies: { ADBE: { ...COMPARABLES.companies.ADBE, price: 101 } } }), ok(good));
    withheld(run(p, { first: other }), "read-failed");
    withheld(first(ok(good), { model: "claude-sonnet-5" }), "read-failed");
    // A reads file with a malformed row does not parse; the stage then has no reads, and every filing waits for one.
    const bad = { schema: 1, session: SESSION, reads: [{ ...raw(p, EV, ok(good)), requestDigest: "not a digest" }], skipped: [],
      spend: { dollars: 0, unknown: { requests: 0, dollars: 0 } } };
    expect(ReaderReads.safeParse(bad).success).toBe(false);
    withheld(run(p, {}), "not-read", true);
  });
  it("a filing whose documents could not be fetched", () => {
    const missing = { ...p, primary: undefined, missing: "sec.gov did not serve its documents" };
    withheld(run(missing as never), "documents-unavailable", true);
  });
  it("a filing the reader did not send, with the reason", () => {
    const d = run(p, {}, { first: "this run's allowance ($8.00) does not cover this read by its ceiling" });
    withheld(d, "not-read", true);
    expect(d.reason).toContain("allowance");
    expect(d.reads).toEqual([{ pass: "first", model: FIRST_READ.model, effort: "medium", status: "not-sent", message: expect.stringContaining("allowance"), read: null }]);
  });
});

describe("the code's own scan and the second read", () => {
  // The 8-K says nothing of the price; the press release states it. A first read that lists nothing must not clear.
  const text = "On December 15, 2026, the Company completed the acquisition of Example Corp.";
  const release = "The Company paid $4.5 billion in cash for Example Corp, funded with cash on hand and $1.2 billion of new term loans.";
  const p = packet(text, release);
  const none = answer(text, { event: { kind: "acquisition", quote: text }, effect: { status: "none", quote: text } });
  const firstRead = raw(p, EV, ok(none));
  const right = answer(text, { event: { kind: "acquisition", quote: text }, amounts: [
    { usd: 4.5e9, role: "effect", description: "cash paid", quote: "The Company paid $4.5 billion in cash" },
    { usd: 1.2e9, role: "other", description: "term loans", quote: "$1.2 billion of new term loans" }] });

  it("sends a second read when the scan finds a material amount the first read did not list", () => {
    // $4.5bn is 4.5% of the $100bn EV (material); $1.2bn is 1.2% (not).
    expect(scanAmounts(prepare(p).exhibit).map(a => a.usd)).toEqual([4.5e9, 1.2e9]);
    const d = run(p, { first: firstRead });
    withheld(d, "second-read-missing", true);
    expect(d.scan.unlisted).toEqual([{ usd: 4.5e9, text: "$4.5 billion" }]);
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
  it("keeps the outcome both reads reach, citing the larger share", () => {
    const listed = answer(text, { event: { kind: "acquisition", quote: text }, amounts: [{ usd: 4.5e9, role: "effect", description: "cash paid", quote: "The Company paid $4.5 billion in cash" }] });
    // Both list $4.5bn; the first misses nothing material, so no second read is sent.
    expect(run(p, { first: raw(p, EV, ok(listed)) })).toMatchObject({ outcome: "note", rule: "2-10pct", ratio: 0.045 });
    // A first read that lists the loans but misses the price (a note at 1.2%? no: under 2%, clear) and a second that agrees on the outcome
    // only by a different amount would still disagree on the outcome; one that lists both agrees with a first that listed the price.
    const partial = answer(text, { event: { kind: "acquisition", quote: text }, amounts: [{ usd: 4.5e9, role: "effect", description: "cash paid", quote: "The Company paid $4.5 billion in cash" }],
      effect: { status: "balance-sheet", quote: "The Company paid $4.5 billion in cash" } });
    const big = packet(text, release + " Revenue for the year was $9.9 billion.");
    const f = raw(big, EV, ok(partial));
    const both = { ...partial, amounts: [...partial.amounts, { usd: 9.9e9, role: "other" as const, description: "revenue", quote: "Revenue for the year was $9.9 billion" }] };
    const d = run(big, { first: f, second: second(big, EV, f, ok(both)) });
    expect([d.outcome, d.rule, d.reason]).toEqual(["note", "2-10pct", "completed, 4.5% of enterprise value (2% to 10%); confirmed by a second read"]);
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
    const f = raw(long, EV, ok(none));
    const d = run(long, { first: f });
    withheld(d, "second-read-missing", true);
    expect(d.scan.unlisted.map(a => a.usd)).toEqual([7e9]);
    expect(d.documents.map(x => x.sentTokens)).toEqual([prepared.primaryTokens, EXHIBIT_TOKENS]);
  });
});

describe("what is sent and what it may cost", () => {
  const p = packet(NOTES, "Press release: $2 billion of senior notes.");
  it("sends Sonnet 5.5 at medium effort first and Opus 5.5 at high effort second, with the schema in output_config", () => {
    const r = readerRequest(p, EV, prepare(p), FIRST_READ);
    expect(r.custom_id).toMatch(/^r1-[a-f0-9]{56}$/);
    expect(r.params).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 12000, output_config: { effort: "medium", format: { type: "json_schema" } } });
    expect(r.params).not.toHaveProperty("thinking");
    expect(r.params.messages[0].content).toContain("Enterprise value saved for 2026-12-11: $100,000,000,000");
    expect(r.params.messages[0].content).toContain("List every US dollar amount at or above $2,000,000,000.");
    expect(readerRequest(p, EV, prepare(p), SECOND_READ).params).toMatchObject({ model: "claude-opus-5-5", max_tokens: 16000, output_config: { effort: "high" } });
    const none = enterpriseValue("JPM", COMPARABLES);
    expect(readerRequest(p, none, prepare(p), FIRST_READ).params.messages[0].content).toContain("No enterprise value is saved for this issuer. List every US dollar amount");
  });
  it("bounds a read's cost by one token per byte sent plus its output limit, at half the list price", () => {
    const r = readerRequest(p, EV, prepare(p), FIRST_READ);
    const bytes = Buffer.byteLength(r.params.system) + Buffer.byteLength(r.params.messages[0].content);
    const ceiling = readCeiling(r, FIRST_READ);
    expect(ceiling).toBeGreaterThan((bytes * 2 + 12000 * 10) / 1e6 * BATCH_DISCOUNT);
    expect(ceiling).toBeLessThan((bytes * 2 + 12000 * 10) / 1e6 * BATCH_DISCOUNT + 0.02);
    expect(readCost(FIRST_READ, { inputTokens: 10_000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteTokens: 0 })).toBeCloseTo(0.02, 10);
    expect(readCost(SECOND_READ, { inputTokens: 10_000, outputTokens: 4000, cachedInputTokens: 0, cacheWriteTokens: 0 })).toBeCloseTo(0.06, 10);
  });
});

describe("reading the documents", () => {
  it("finds US dollar amounts as filings write them", () => {
    const found = scanAmounts("$1.25 billion; US$500 million; USD 75,000,000; $1.5bn; $300M; 2.5 billion dollars; €400 million; $0.82 per share; $12,345");
    // In the order written; the euro amount is not read.
    expect(found.map(a => a.usd)).toEqual([1.25e9, 5e8, 7.5e7, 1.5e9, 3e8, 2.5e9, 0.82, 12345]);
  });
  it("forgives typographic quotes, dashes and spacing, and nothing else", () => {
    expect(normalized("the Company\u2019s  \u201Cnotes\u201D \u2014 due")).toBe("the Company's \"notes\" - due");
    expect(checkRead(answer("Company's \"notes\" - due 2036"), ["The Company\u2019s \u201Cnotes\u201D \u2014 due 2036."]).ok).toBe(true);
    expect(checkRead(answer("Company's notes due 2036"), ["The Company\u2019s \u201Cnotes\u201D \u2014 due 2036."]).ok).toBe(false);
    expect(checkRead(answer("company's \"notes\" - due 2036"), ["The Company\u2019s \u201Cnotes\u201D \u2014 due 2036."]).ok).toBe(false);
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
    const text = "On December 15, 2026, the Board appointed Jane Doe as a director of the Company.";
    const q = packet(text, null, { event: p.event });
    const cleared = run(q, { first: raw(q, EV, ok(answer(text, { event: { kind: "governance", quote: text }, effect: { status: "none", quote: text } }))) });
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
  it("never writes a quote the candidate tree would reject", () => {
    const text = "Questions to investor.relations@example.com. On December 15, 2026, the Company completed the issuance of $2 billion of notes.";
    const q = packet(text, null);
    const d = run(q, { first: raw(q, EV, ok(answer(text, { amounts: [effect(2e9, text)] }))) });
    expect(d.outcome).toBe("note");
    expect(JSON.stringify(d)).not.toContain("@example.com");
    expect(d.note).toMatch(/\[not publishable: sha256 [a-f0-9]{16}\]/);
    const file = FilingDecisions.parse({ schema: 1, asOf: SESSION, decisions: [d] });
    expect(() => checkedJson("src/data/universe/filing-decisions.json", Buffer.from(JSON.stringify(file)), new Set(["ADBE"]))).not.toThrow();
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
  it("is empty with the reader off, and decides nothing", () => {
    const off = readerEvidence(ReaderRequests.parse({ schema: 1, session: SESSION, enabled: false, reason: "off", retry: [], packets: [] }), null, [candidate]);
    expect(ReaderEvidence.parse(off).packets).toEqual([]);
    expect(decideAll(off, () => EV, SESSION)).toEqual([]);
  });
});
