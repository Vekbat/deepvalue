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
  if (held.method !== null) assert.match(held.method, /^[A-Za-z0-9 /().,&%'+-]{1,80}$/);
  return value === null ? "no value published " + held.asOf
    : value + (held.method ? " (" + held.method + ")" : "") + " published " + held.asOf + (price ? " against a " + price + " close" : "");
}

/** Markdown lines: each withheld issuer at its held figures, each filing with the exact row that clears it. */
export function registerLines(register) {
  const { issuers, releases } = register ?? {};
  assert(Array.isArray(issuers) && Array.isArray(releases), "Missing withheld issuer register");
  const lines = ["Withheld pending SEC review, at last published values: " + (issuers.length ? issuers.length + " issuers." : "none.")];
  for (const { ticker, held, events } of issuers) {
    lines.push("- " + symbolOf(ticker) + " held at " + heldText(held));
    for (const { symbol, event } of events)
      lines.push("  - " + filing(event) + " · clear with `[\"" + symbolOf(symbol) + "\", \"" + event.accession +
        "\", <disposition>, \"" + eventDigest(event) + "\", <sec.gov sources>]` in scripts/refresh/reviewedEvents.ts");
  }
  lines.push("Filings published on the filed statements, with a cited note (earnings releases, pending deals, unreviewed filings): " + (releases.length ? releases.length + "." : "none."));
  for (const { ticker, event } of releases) lines.push("- " + symbolOf(ticker) + " · " + filing(event));
  return lines;
}
