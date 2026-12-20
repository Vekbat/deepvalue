// No application imports: the trusted publisher (publish.mjs) reads the withheld-issuer register from the
// hash-bound evidence and writes it into the proposal's note and pull request with plain checks of its own.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// The same canonical digest as src/data/contentDigest.ts: the value a reviewedEvents row binds a filing to.
const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const fields = Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return "{" + fields.map(([k, v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
  }
  if (value === undefined || (typeof value === "number" && !Number.isFinite(value))) throw Error("Invalid digest input");
  return JSON.stringify(value);
};
export const eventDigest = event => createHash("sha256").update(canonical(event)).digest("hex");

const symbolOf = s => (assert.match(s, /^[A-Z][A-Z0-9-]{0,9}$/), s);
const money = v => v === null ? null : (assert(typeof v === "number" && Number.isFinite(v)), "$" + v.toFixed(2));
const filing = ({ form, accession, filed, unreadItems }) => {
  assert.match(form, /^[A-Z0-9][A-Z0-9 ./()-]{0,63}$/);
  assert.match(accession, /^\d{10}-\d\d-\d{6}$/);
  assert.match(filed, /^\d{4}-\d\d-\d\d$/);
  // As formName (src/data/universe/filingHolds.ts) names it: an unfamiliar form, or its amendment, by what it is.
  return (form === "OTHER" ? "SEC filing" : form === "OTHER/A" ? "SEC filing amendment" : form) +
    (unreadItems ? " (item list unreadable)" : "") + " " + accession + " filed " + filed;
};
function heldText(held) {
  if (held === null) return "outside peer, nothing published";
  assert.match(held.asOf, /^\d{4}-\d\d-\d\d$/);
  const value = money(held.value), price = money(held.price);
  if (held.method !== null) assert.match(held.method, NAME);
  return value === null ? "no value published " + held.asOf
    : value + (held.method ? " (" + held.method + ")" : "") + " published " + held.asOf + (price ? " against a " + price + " close" : "");
}

/**
 * A failed weekly check that contains one issuer (plan P4), in a line: what failed and since which run. Each ends by rule
 * (scripts/refresh/containment.ts), so no clearing row is written for it.
 */
const KINDS = ["method", "check", "availability", "sign", "beta", "report"];
// The register's own patterns (pendingFilings.ts NAME and SUBJECT), so the note writes every register the schema admits
// and refuses nothing it accepts (Gemini G5); tests/refresh/registerNote.test.ts compares the two character by character.
export const NAME = /^[A-Za-z0-9 /().,&%'+:_-]{1,80}$/;
export const SUBJECT = /^[A-Za-z][A-Za-z0-9 :._-]{0,79}$/;
const word = (v, pattern = NAME) => (assert(typeof v === "string" && pattern.test(v), "Invalid check field"), v);
const DAY = /^\d{4}-\d\d-\d\d$/;
const count = v => (assert(Number.isSafeInteger(v) && v > 0, "Invalid split ratio"), v);
/** A held share split (scripts/refresh/splitReview.ts): which, why, and the reviewed decision that also clears it. */
function heldSplit({ date, numerator, denominator, reportedAfter, irregular, reason }) {
  assert.match(date, DAY);
  if (reportedAfter !== null) assert.match(reportedAfter, DAY);
  const why = [reportedAfter !== null && "reported after the " + reportedAfter + " release", irregular === true && "irregular ratio", reason].filter(Boolean);
  assert(why.length, "Invalid held split");
  return " · " + count(numerator) + "-for-" + count(denominator) + " split effective " + date + " (" + why.join(", ") +
    "), or a reviewed decision in scripts/refresh/reviewedSplits.json";
}
function check({ kind, since, subject, from, to, report, split }) {
  assert(KINDS.includes(kind), "Invalid check kind");
  assert.match(since, /^\d{4}-\d\d-\d\d$/);
  const change = from !== undefined || to !== undefined ? " from " + (from === null || from === undefined ? "none" : word(from)) +
    " to " + (to === null || to === undefined ? "none" : word(to)) : "";
  const cited = report ? " · " + filing({ form: report.form, accession: report.accession, filed: report.filed }) + " for the period ended " +
    (assert.match(report.period, /^\d{4}-\d\d-\d\d$/), report.period) : "";
  return "  - model review: " + (kind === subject ? kind : kind + " " + word(subject, SUBJECT)) + change + cited +
    (split ? heldSplit(split) : "") + " · since the " + since + " run, ends by rule";
}

/** The register as blocks of Markdown lines: a heading, then one block per withheld issuer (its line, a line per filing
 * with the exact row that clears it and a line per failed check), then a heading and a line per cited filing on the
 * filed statements. */
function registerBlocks(register) {
  const { issuers, releases } = register ?? {};
  assert(Array.isArray(issuers) && Array.isArray(releases), "Missing withheld issuer register");
  const blocks = [{ lines: ["Withheld pending SEC or model review, at last published values: " + (issuers.length ? issuers.length + " issuers." : "none.")] }];
  for (const { ticker, held, events, checks = [] } of issuers) {
    assert(Array.isArray(checks), "Invalid checks");
    const lines = ["- " + symbolOf(ticker) + " held at " + heldText(held)];
    for (const { symbol, event } of events)
      lines.push("  - " + filing(event) + " · clear with `[\"" + symbolOf(symbol) + "\", \"" + event.accession +
        "\", <disposition>, \"" + eventDigest(event) + "\", <sec.gov sources>]` in scripts/refresh/reviewedEvents.ts");
    for (const c of checks) lines.push(check(c));
    blocks.push({ issuer: true, filings: events.length, lines });
  }
  blocks.push({ lines: ["Filings published on the filed statements, with a cited note (earnings releases, pending deals, unreviewed filings): " + (releases.length ? releases.length + "." : "none.")] });
  for (const { ticker, event } of releases) blocks.push({ release: true, lines: ["- " + symbolOf(ticker) + " · " + filing(event)] });
  return blocks;
}

/** Markdown lines: each withheld issuer at its held figures, each filing with the exact row that clears it. */
export function registerLines(register) {
  return registerBlocks(register).flatMap(block => block.lines);
}

/**
 * GitHub rejects a pull request body over 65,536 characters. The publisher keeps the whole body under this many UTF-8
 * bytes, which is never fewer than its characters.
 */
export const BODY_LIMIT = 60000;
const bytes = text => Buffer.byteLength(text, "utf8");

/**
 * The pull request body: `before`, the register note and `after`, under `limit` bytes. The whole register when it fits.
 * Otherwise every whole entry that fits, in register order (an issuer always with all its filings and clearing rows),
 * then a line counting what is left out and pointing to `full`: links to the complete register. A week with about 200
 * withheld filings or more reaches the cap (about 300 bytes a filing).
 */
export function proposalBody(register, { before, after, full, limit = BODY_LIMIT }) {
  assert(typeof before === "string" && typeof after === "string" && Array.isArray(full) && full.length > 0);
  for (const link of full) assert.match(link, /^https:\/\/github\.com\/Vekbat\/deepvalue\/[!-~]+$/);
  const blocks = registerBlocks(register);
  const whole = before + blocks.flatMap(block => block.lines).join("\n") + after;
  if (bytes(whole) < limit) return whole;
  const issuers = blocks.filter(b => b.issuer), releases = blocks.filter(b => b.release);
  const footer = (shown) => {
    const listed = shown.filter(b => b.issuer), noted = shown.filter(b => b.release);
    const filings = issuers.reduce((n, b) => n + b.filings, 0), listedFilings = listed.reduce((n, b) => n + b.filings, 0);
    return "Listed above: " + listed.length + " of " + issuers.length + " withheld issuers (" + listedFilings + " of " +
      filings + " filings) and " + noted.length + " of " + releases.length + " noted filings, to keep this body within " +
      "GitHub's limit. Every issuer, filing and clearing row: " + full.join(" and ") + ".";
  };
  const shown = [];
  let text = "";
  for (const block of blocks) {
    const next = text + (text ? "\n" : "") + block.lines.join("\n");
    // The footer's own length grows by a digit or two as entries are added: measure it with this entry in.
    if (bytes(before + next + "\n" + footer([...shown, block]) + after) >= limit) break;
    shown.push(block);
    text = next;
  }
  const body = before + text + (text ? "\n" : "") + footer(shown) + after;
  assert(bytes(body) < limit, "Pull request body over " + limit + " bytes");
  return body;
}
