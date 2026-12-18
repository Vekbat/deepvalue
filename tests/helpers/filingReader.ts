// Fixtures for the AI filing reader (scripts/refresh/filingReader.ts): an 8-K and its exhibit as sec.gov would serve
// them, the packet the SEC step records, and a read as the paid step records it, bound to the exact request the stage
// recomputes. No network, key or model: every answer is written here.
import { digest, sha } from "@/data/contentDigest";
import {
  FIRST_READ, prepare, ReaderPacket, readerRequest, SECOND_READ, secondReadFor, type Amount, type EvTrace, type FilingPacket, type RawRead,
  type ReadModel, type SavedComparables, type ValidRead,
} from "../../scripts/refresh/filingReader";
import { EventEntry, type EventTarget } from "../../scripts/refresh/submissionWindow";

/** ADBE's CIK, as the SEC lists it; any member's would do. */
export const CIK = "0000796343";
export const SESSION = "2026-12-18";

export function event(overrides: Partial<EventTarget> = {}): EventTarget {
  return EventEntry.parse({ cik: CIK, accession: "0000796343-26-000201", filed: "2026-12-15", accepted: "2026-12-15T21:05:50.000Z",
    form: "8-K", period: "2026-12-15", classification: "other", items: ["8.01", "9.01"], ...overrides });
}

const folder = (e: EventTarget) => "https://www.sec.gov/Archives/edgar/data/" + Number(e.cik) + "/" + e.accession.replaceAll("-", "") + "/";
const doc = (e: EventTarget, name: string, body: string) => ({ name, url: folder(e) + name, body, sha256: sha(body) });

/** The 8-K's cover page, as filers write it: no quote may rest on it (filingReaderText.ts boilerplateRegions). */
export const COVER = "Check the appropriate box below if the Form 8-K filing is intended to simultaneously satisfy the filing obligation of the registrant under any of the following provisions";
/** Its signature block. */
export const SIGNATURE = "the registrant has duly caused this report to be signed on its behalf by the undersigned hereunto duly authorized";
/**
 * The rest of an 8-K's cover page as the Dec 8-11, 2026 filings write it: file numbers, the check boxes' rule citations,
 * the Section 12(b) table with `title` as its registered class, and the emerging growth company sentence. A packet has it
 * only when asked (`cover`).
 */
export function formCover(title = "Common Stock, par value $0.0001 per share"): string {
  return `<table><tr><td>Delaware</td><td>0-15175</td><td>77-0019522</td></tr>
<tr><td>(State or other jurisdiction of incorporation)</td><td>(Commission File Number)</td><td>(IRS Employer Identification No.)</td></tr></table>
<p>345 Park Avenue, San Jose, California 95110-2704</p><p>(408) 536-6000</p>
<p>\u2610 Written communications pursuant to Rule 425 under the Securities Act (17 CFR 230.425)</p>
<p>\u2610 Soliciting material pursuant to Rule 14a-12 under the Exchange Act (17 CFR 240.14a-12)</p>
<p>\u2610 Pre-commencement communications pursuant to Rule 14d-2(b) under the Exchange Act (17 CFR 240.14d-2(b))</p>
<p>\u2610 Pre-commencement communications pursuant to Rule 13e-4(c) under the Exchange Act (17 CFR 240.13e-4(c))</p>
<p>Securities registered pursuant to Section 12(b) of the Act:</p>
<table><tr><td>Title of each class</td><td>Trading Symbol(s)</td><td>Name of each exchange on which registered</td></tr>
<tr><td>${title}</td><td>ADBE</td><td>The Nasdaq Stock Market LLC</td></tr></table>
<p>Indicate by check mark whether the registrant is an emerging growth company as defined in Rule 405 of the Securities Act of 1933 (&#167;230.405 of this chapter) or Rule 12b-2 of the Securities Exchange Act of 1934 (&#167;240.12b-2 of this chapter).</p>
<p>Emerging growth company \u2610</p>
<p>If an emerging growth company, indicate by check mark if the registrant has elected not to use the extended transition period for complying with any new or revised financial accounting standards provided pursuant to Section 13(a) of the Exchange Act. \u2610</p>`;
}

/** `cover`: more of the cover page, after its check-the-box sentence (formCover). */
type PacketOptions = { symbol?: string; ticker?: string; event?: EventTarget; cover?: string };
/** An 8-K whose Item 8.01 says `text`, linking its exhibit, and that exhibit (a press release) saying `release`. */
export function packet(text: string, release: string | null, options: PacketOptions = {}): ReaderPacket {
  return ReaderPacket.parse(anyPacket(text, release, options));
}
/** The same for any 8-K, one the weekly reader would not read included (the backtest's `--all`). */
export function anyPacket(text: string, release: string | null, options: PacketOptions = {}): FilingPacket {
  const e = options.event ?? event();
  const symbol = options.symbol ?? "ADBE", ticker = options.ticker ?? symbol;
  const primary = doc(e, "adbe-20261215.htm", `<html><body><div style="display:none"><ix:header>hidden</ix:header></div>
<p>UNITED STATES SECURITIES AND EXCHANGE COMMISSION</p><p>Washington, D.C. 20549</p><p>FORM 8-K</p>
<p>CURRENT REPORT Pursuant to Section 13 or 15(d) of the Securities Exchange Act of 1934</p>
<p>Date of Report (Date of earliest event reported): ${e.filed}</p><p>${ticker} Inc. (Exact name of registrant as specified in its charter)</p>
<p>${COVER}:</p>${options.cover ?? ""}
<p>Item 8.01 Other Events.</p><p>${text}</p>
<p>Item 9.01 Financial Statements and Exhibits.</p>${release === null ? "" : `<p><a href="ex991-20261215.htm">Exhibit 99.1</a> Press release.</p>`}
<p>SIGNATURES</p><p>Pursuant to the requirements of the Securities Exchange Act of 1934, ${SIGNATURE}.</p>
</body></html>`);
  const exhibit = release === null ? undefined : doc(e, "ex991-20261215.htm", `<html><body><p>FOR IMMEDIATE RELEASE</p><p>${release}</p></body></html>`);
  return { symbol, ticker, event: e, eventDigest: digest({ symbol, event: e }), primary, ...(exhibit ? { exhibit } : {}) };
}

/** Saved comparables with one issuer whose enterprise value is exactly $100 billion (1bn shares at $100, no net debt). */
export const COMPARABLES: SavedComparables = { priceDate: "2026-12-11", companies: {
  ADBE: { period: "LTM Aug 2026", price: 100, priceAsOf: "2026-12-11", dilutedShares: 1e9, netDebtAndOtherClaims: 0 },
  BA: { period: "LTM Sep 2026", price: 159.87, priceAsOf: "2026-12-11", dilutedShares: 792449940, netDebtAndOtherClaims: 28269000000, exclusion: "Saved accounts exclude a transfer." },
} };

/** A read that passes every check: an event, its status and effect, and amounts, each quoted from `text`. */
export function answer(text: string, over: Partial<ValidRead> = {}): ValidRead {
  return {
    event: { kind: "debt-financing", quote: text },
    completed: { status: "yes", quote: text },
    effect: { status: "balance-sheet", quote: text },
    amounts: [],
    dates: [],
    ...over,
  };
}

/** One read as the paid step records it: the answer (or failure) to exactly the request the stage recomputes. */
export function raw(p: FilingPacket, ev: EvTrace, outcome: RawRead["outcome"], options: { read?: ReadModel; followUp?: readonly Amount[];
  usage?: RawRead["usage"] } = {}): RawRead {
  const read = options.read ?? FIRST_READ;
  const request = readerRequest(p, ev, prepare(p), read, options.followUp ?? [], { run: "17", attempt: "1" });
  return { pass: read.pass, eventDigest: p.eventDigest, model: read.model, effort: read.effort, requestDigest: digest(request.params),
    customId: request.custom_id, ceiling: 0.1, outcome,
    usage: options.usage === undefined ? { inputTokens: 5000, outputTokens: 1500, cachedInputTokens: 0, cacheWriteTokens: 0 } : options.usage };
}
export const ok = (value: unknown): RawRead["outcome"] => ({ ok: true, value });
export const failed = (kind: Extract<RawRead["outcome"], { ok: false }>["kind"], message = "failed"): RawRead["outcome"] => ({ ok: false, kind, message });

/** The second read a first read leads to, answered with `value`, bound to the material amounts it is asked to account for. */
export function second(p: FilingPacket, ev: EvTrace, first: RawRead, value: RawRead["outcome"]): RawRead {
  const followUp = secondReadFor(p, ev, prepare(p), first);
  if (!followUp.length) throw Error("No second read follows this first read");
  return raw(p, ev, value, { read: SECOND_READ, followUp });
}
/** A first read and, where the code asks for one, the second read with the same answer. */
export function reads(p: FilingPacket, ev: EvTrace, value: RawRead["outcome"], secondValue: RawRead["outcome"] = value): RawRead[] {
  const first = raw(p, ev, value);
  return secondReadFor(p, ev, prepare(p), first).length ? [first, second(p, ev, first, secondValue)] : [first];
}
