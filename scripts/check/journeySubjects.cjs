// Which issuer each release journey runs on. A weekly release may withhold any issuer pending SEC or model review
// (src/data/universe/pending-filings.json), members and outside peers alike, so no journey depends on a fixed issuer:
// each runs on its usual subject unless the release withholds it, then on the next published issuer that has what the
// journey needs (its kind and the saved data its steps read), and fails only when no published issuer has it.
// Pure over the register, the built Terminal rows and the saved files; tests/scripts/journeySubjects.test.ts runs it
// on every fixture register.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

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

  return { held, peerTest, peerSubject, touch, bank, dcf, ROLLING };
}

/**
 * The release's withheld issuers, as each surface must show them. A member has a Terminal row published masked: no
 * value, gap, method or estimate, under review, with a note that cites its first filing; its close is still the dated
 * quote. An outside peer has no Terminal row of its own: it stays in other companies' peer sets on its saved filed
 * figures and this release's close, so it must be a saved peer, quoted at `date`, and never a row.
 */
function checkHeld(register, rows, date) {
  const failures = [];
  const fail = (message) => failures.push(message);
  const members = new Set(entries.map((e) => e.ticker));
  for (const issuer of register.issuers) {
    const { ticker } = issuer;
    const row = rows.find((r) => r.ticker === ticker);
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
    // A filing hold cites its first filing; a contained issuer (plan P4) says it is pending model review.
    const reason = issuer.checks?.length ? (issuer.events.length ? "Pending SEC and model review." : "Pending model review.") : "Pending SEC review.";
    if (!row.note?.startsWith("Valuation withheld. " + reason)) fail(ticker + ": note does not give its hold's reason");
    else if (issuer.events.length && !row.note.includes(issuer.events[0].event.accession)) fail(ticker + ": note does not cite its filing");
  }
  return failures;
}

module.exports = { journeySubjects, checkHeld, read };
