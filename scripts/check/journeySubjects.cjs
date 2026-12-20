// Which issuer each release journey runs on. A weekly release may withhold any issuer pending SEC or model review
// (src/data/universe/pending-filings.json), members and outside peers alike, so no journey depends on a fixed issuer:
// each runs on its usual subject unless the release withholds it, then on the next published issuer that has what the
// journey needs (its kind and the saved data its steps read), and fails only when no published issuer has it.
// Pure over the register, the built Terminal rows and the saved files; tests/scripts/journeySubjects.test.ts runs it
// on every fixture register.
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { isDeepStrictEqual } = require("node:util");

const root = join(__dirname, "../..");
const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const peerGroups = read("src/data/universe/peers.json");
const { betas } = read("src/data/reference/betas.json");
const { entries } = read("src/data/universe/companies.json");
const { peers: savedPeers } = read("src/data/demo/peers.json");

// Disney's peers are its reviewed starting set (src/workspace/peers.ts), not a generated group.
const DISNEY_PEERS = ["CMCSA", "NFLX", "FOXA", "LYV", "TKO"];
// Issuers whose current cash flow model tests/fixtures/dec2026.ts rebuilds independently (rollingDcf) and whose
// Terminal peer test the check can price on its own. AXON's saved basis is frozen (tests/export/valuationBasis.test.ts)
// and Apple's headline multiple adds back stock compensation, so neither stands in.
const ROLLING = ["DIS", "APD", "TRMB", "TWLO", "VZ", "NEM"];
// The peer each subject's journey omits: the one the original browser examples used, otherwise the first in its set.
const OMIT = { DIS: "LYV", APD: "LIN" };

function choose(journey, candidates, eligible) {
  const ticker = candidates.find(eligible);
  if (!ticker) throw new Error("No published issuer can carry the " + journey + " journey: " +
    "each candidate is withheld pending SEC or model review or lacks the data it needs (" + candidates.slice(0, 12).join(", ") +
    (candidates.length > 12 ? ", …" : "") + ")");
  return ticker;
}

/** `register`: the release's register. `rows`: its published Terminal rows (.generated/terminal.json). */
function journeySubjects(register, rows) {
  const carries = new Map(register.issuers.filter(i => i.carry).map(i => [i.ticker, i.carry]));
  const held = new Set(register.issuers.map((issuer) => issuer.ticker));
  const row = (ticker) => rows.find((r) => r.ticker === ticker);
  const published = (ticker, kind) => !held.has(ticker) && row(ticker)?.kind === kind;
  // A subject the journey can value: published, of its kind, with a value per share in this release (an issuer the
  // release excludes, such as Costco after its December special dividend, publishes none).
  const valued = (ticker, kind) => published(ticker, kind) && row(ticker).value !== null;
  // A cash flow subject: valued, on the standard model (not a different lens), with a DCF estimate to edit.
  const cashFlows = (ticker) => valued(ticker, "operating") && row(ticker).state !== "lens" && (row(ticker).valuation?.dcf ?? null) !== null;
  const byCap = (kind) => rows.filter((r) => r.kind === kind).toSorted((a, b) => b.marketCap - a.marketCap).map((r) => r.ticker);
  const name = (ticker) => entries.find((e) => e.ticker === ticker).name;
  const peersOf = (ticker) => (ticker === "DIS" ? DISNEY_PEERS : peerGroups[ticker].tickers);

  // The Terminal's peer test and estimate steps: an operating issuer whose model and peer test the check prices on its
  // own. Air Products leads the Terminal journey and Disney the acceptance flows, each the other's stand-in first.
  const peerTest = (ticker) => ({ ticker, name: name(ticker), peers: peersOf(ticker), omit: OMIT[ticker] ?? peersOf(ticker)[0] });
  const peerSubject = (preferred) => peerTest(choose("Terminal peer test",
    [preferred, ...ROLLING.filter((t) => t !== preferred)], cashFlows));

  // Touch editing and saved cases: an operating issuer in US dollars whose latest twelve months are a fiscal year, so
  // the figure the financials view opens on is reported in a 10-K and its source links to that filing.
  const fiscalYear = (ticker) => {
    const { financials } = read("src/data/demo/" + ticker + ".json");
    const annual = financials.annual.incomeStatements.at(-1)?.date;
    return financials.currency === "USD" && annual !== undefined && annual === financials.ltm?.incomeStatement?.date;
  };
  const touch = () => choose("touch editing and saved case",
    [...new Set(["AAPL", "V", "QCOM", ...byCap("operating")])], (t) => cashFlows(t) && fiscalYear(t));

  // Bank editing: a bank whose cost of equity the check rebuilds from its peer group's saved betas.
  const bank = () => choose("bank editing", [...new Set(["JPM", ...peerGroups.JPM.tickers, ...byCap("bank")])],
    (t) => valued(t, "bank") && peerGroups[t]?.tickers.every((p) => betas[p]));

  // Desktop DCF editing and both workbooks: Apple, whose Dec 8 edits the fixture prices, or else an issuer whose base
  // and year-two growth edit the fixture rebuilds (rollingDcf).
  const dcf = () => choose("desktop DCF editing", ["AAPL", ...ROLLING], cashFlows);

  return { held, carries, peerTest, peerSubject, touch, bank, dcf, ROLLING };
}

const DAY = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/**
 * A carried issuer (scripts/refresh/carried.ts) as the release must publish it, from its carry record and the stored
 * values alone (`store`: src/data/universe/carried.json): the company file the record's digest names, and a Terminal row
 * that is exactly the stored row, flagged for review with a note dated by the release its values are from, at that
 * release's close. Returns the failures and, when there are none, the carried quote.
 */
function checkCarried(issuer, row, store) {
  const failures = [];
  const { ticker } = issuer;
  const from = issuer.carry.from;
  const entry = store?.issuers?.[ticker];
  if (!entry) return { failures: [ticker + ": carried without its stored values"] };
  if (createHash("sha256").update(entry.company).digest("hex") !== from.snapshot) failures.push(ticker + ": carried company file is not the one its carry records");
  const { quote, financials } = JSON.parse(entry.company);
  if (financials?.identity?.ticker !== ticker || quote?.ticker !== ticker || quote.asOf !== from.asOf || !(quote.price > 0))
    failures.push(ticker + ": carried quote is not its release's close");
  if (entry.riskFree?.asOf > from.asOf) failures.push(ticker + ": carried rate is dated after its release");
  const { state, note, carriedAsOf, ...shown } = row;
  const stored = { ...entry.row };
  delete stored.state;
  delete stored.note;
  if (!isDeepStrictEqual(shown, stored)) failures.push(ticker + ": row is not the one its release published");
  if (state !== "review" || carriedAsOf !== from.asOf) failures.push(ticker + ": row is not flagged with the date its values are from");
  if (!/^Not updated (this week|for \d+ weeks): /.test(note ?? "") || !note.endsWith(" Values are as of " + DAY(from.asOf) + "."))
    failures.push(ticker + ": note does not say why it is not updated and the date of its values");
  if (quote && row.price !== quote.price) failures.push(ticker + ": row price is not its release's close");
  return { failures, quote };
}

/**
 * The release's withheld issuers, as each surface must show them. A member has a Terminal row published masked: no
 * value, gap, method or estimate, under review, with a note that cites its first filing; its close is still the dated
 * quote. An outside peer has no Terminal row of its own: it stays in other companies' peer sets on its saved filed
 * figures and this release's close, so it must be a saved peer, quoted at `date`, and never a row.
 */
/** A row's figures that rest on its close (src/data/universe/filingHolds.ts PRICED). */
const PRICED = ["price", "marketCap", "evEbitda", "priceEarnings", "priceToBook", "dividendYield", "priceToFfo", "enterprise", "evSales",
  "fcfYield", "dispersion"];
function checkHeld(register, rows, date, store = read("src/data/universe/carried.json")) {
  const failures = [];
  const fail = (message) => failures.push(message);
  const members = new Set(entries.map((e) => e.ticker));
  for (const issuer of register.issuers) {
    const { ticker } = issuer;
    const row = rows.find((r) => r.ticker === ticker);
    // A carried issuer with values shows exactly its last good release's row, flagged; it is not masked.
    if (issuer.carry?.from && members.has(ticker)) {
      if (!row) fail("Missing carried member " + ticker);
      else failures.push(...checkCarried(issuer, row, store).failures);
      continue;
    }
    if (!members.has(ticker)) {
      if (row) fail(ticker + ": an outside peer has a Terminal row");
      const peer = savedPeers[ticker];
      if (!peer) fail(ticker + ": withheld outside peer is not a saved peer");
      else if (peer.quote?.asOf !== date || !(peer.quote.price > 0) || !peer.figures) fail(ticker + ": outside peer is not quoted at " + date);
      if (issuer.held !== null) fail(ticker + ": outside peer carries a held value");
      continue;
    }
    if (!row) { fail("Missing withheld member " + ticker); continue; }
    if ([row.value, row.gap, row.method].some((v) => v !== null) || row.state !== "review") fail(ticker + ": row is not masked");
    for (const field of ["dcf", "evEbitda", "priceEarnings"]) if ((row.valuation?.[field] ?? null) !== null) fail(ticker + ": " + field + " published");
    // Carried with no good values to keep: no close at all, neither this week's nor a figure resting on it (withheldCarry).
    if (issuer.carry) for (const field of PRICED) if (field in row && row[field] !== null) fail(ticker + ": " + field + " published without values to carry");
    // A filing hold cites its first filing; a contained issuer (plan P4) says it is pending model review; one carried
    // without good values to carry (carried.ts, `from: null`) that it is not updated.
    const reason = issuer.carry ? "Not updated this week." : issuer.checks?.length ? (issuer.events.length ? "Pending SEC and model review." : "Pending model review.") : "Pending SEC review.";
    if (!row.note?.startsWith("Valuation withheld. " + reason)) fail(ticker + ": note does not give its hold's reason");
    else if (issuer.events.length && !row.note.includes(issuer.events[0].event.accession)) fail(ticker + ": note does not cite its filing");
  }
  return failures;
}

module.exports = { journeySubjects, checkHeld, checkCarried, read };
