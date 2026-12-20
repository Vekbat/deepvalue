// Read the build on disk independently of the browser. No app filter, peer,
// holdings, formatting or valuation code is used to compute expectations.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { require: load } = require("tsx/cjs/api");
const { appleScenarios, editScenarios, historicalDcf, rollingDcf, quoteDay } = load("../../tests/fixtures/dec2026.ts", __filename);
const { RISK_FREE_RATE_SNAPSHOT, EQUITY_RISK_PREMIUM } = load("../../src/data/reference/index.ts", __filename);
const { historicalRows, comparisonGroups } = load("../../tests/helpers/comparisons.ts", __filename);
const { rows, date, key } = require("../../.generated/terminal.json");
const market = require("../../.generated/market.json");
const { entries } = require("../../src/data/universe/companies.json");
const { companies, priceDate, carried: carriedPeers = {} } = require("../../src/data/reference/peer-multiples.json");
const { betas } = require("../../src/data/reference/betas.json");
const peerGroups = require("../../src/data/universe/peers.json");
const { APD } = peerGroups;
// Issuers this release withholds pending SEC review. Their published rows carry no current value, so the journeys
// check their held presentation and run their valuation steps on a published issuer instead (journeySubjects.cjs);
// npm test and market:reconcile still check the models behind them, unpublished.
const register = require("../../src/data/universe/pending-filings.json");
const { journeySubjects, checkHeld, checkCarried } = require("./journeySubjects.cjs");
// Carried issuers (scripts/refresh/carried.ts) publish their last good release's row, close and company file, stored here.
const store = require("../../src/data/universe/carried.json");
const subjects = journeySubjects(register, rows);
const { held, carries } = subjects;
// Avoid retaining a full copy of every filing in each browser check process.
const quoteFor = ticker => JSON.parse(readFileSync(join(__dirname, "../../src/data/demo", ticker + ".json"), "utf8")).quote;
// The close a company's page and row show: a carried issuer's is its carried release's (src/data/universe/carried.json).
const closeFor = ticker => {
  if (carries.get(ticker)?.from === null) return null;
  const entry = carries.has(ticker) ? store.issuers[ticker] : null;
  return (entry ? JSON.parse(entry.company).quote : quoteFor(ticker)).price;
};
const usd = value => value == null ? "—" : value.toLocaleString("en-US", { style: "currency", currency: "USD" });
const symbols = list => list.map(r => r.ticker);
const byCap = (a, b) => b.marketCap - a.marketCap;
const chemicals = ["APD", "DD", "ECL", "IFF", "LIN", "PPG", "SHW", "ALB", "LYB", "DOW", "CTVA", "CF", "MOS"];
const inChemicals = r => chemicals.includes(r.ticker);
const ordered = ["ALB", "CF", "DD", "DOW"];
const basket = ["APD", "LIN", "PPG"];
const median = numbers => {
  assert.ok(numbers.length >= 3 && numbers.every(Number.isFinite));
  const a = numbers.toSorted((l, r) => l - r);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
};
function exposure(list) {
  const positions = basket.map(t => list.find(r => r.ticker === t)).filter(r => r.price !== null);
  if (positions.length !== basket.length) return null;
  const total = positions.reduce((sum, r) => sum + r.price, 0);
  const review = positions.filter(r => r.state === "review").reduce((sum, r) => sum + r.price, 0);
  return { total: usd(total), review: (review / total).toLocaleString("en-US", { style: "percent", maximumFractionDigits: 2 }) };
}
function comparison(list) {
  const { opposite, eligible } = comparisonGroups(list);
  return { tickers: symbols(opposite.toSorted(byCap)), eligible };
}

// Frozen controls from 2230f1852b6036d540b102beb481a23ec5463733. Check the
// original browser examples even after the session or review flags change.
const prior = comparison(historicalRows);
assert.deepEqual([prior.tickers.length, prior.eligible, prior.tickers[0]], [131, 386, "NVDA"]);
const priorChem = historicalRows.filter(inChemicals);
assert.deepEqual([priorChem.length, comparison(priorChem).tickers.length, comparison(priorChem).eligible], [12, 2, 11]);
assert.deepEqual(exposure(historicalRows), { total: "$950.74", review: "87.08%" });
assert.deepEqual(ordered.map(t => usd(historicalRows.find(r => r.ticker === t).price)), ["$79.71", "$116.58", "$155.98", "$28.36"]);
assert.deepEqual(Object.values(appleScenarios()).map(usd), ["$139.37", "$192.27", "$152.67"]);
assert.deepEqual(["APD", "DIS"].map(t => usd(historicalDcf(t).value)), ["$86.33", "$107.70"]);

// Match every USD mark and its session before counting strict crossings.
// Include all members, even those lacking a valuation or carrying a flag.
assert.deepEqual([market.date, market.key, market.companies], [date, key, entries.length]);
assert.equal(priceDate, date);
assert.deepEqual(symbols(rows).sort(), symbols(entries).sort());
for (const row of rows) {
  const { ticker, price, kind } = row;
  // A carried issuer's close is its carried release's, from the stored company file its carry records, never this week's;
  // its figures as a peer are that release's too, dated (scripts/universe/peer-multiples.ts `carried`), while its own
  // figures stay at this week's close for its own unpublished model.
  const carry = register.issuers.find(i => i.ticker === ticker)?.carry;
  if (carry?.from === null) {
    assert.equal(price, null, ticker);
    assert.equal(row.carriedAsOf, undefined, ticker);
    // checkHeld below independently checks the whole mask, including every price-based field.
    continue;
  }
  const carried = carry?.from ? checkCarried({ ticker, carry }, row, store) : null;
  if (carried) assert.deepEqual(carried.failures, [], ticker);
  const quote = carried ? carried.quote : quoteFor(ticker);
  const close = carried ? carry.from.asOf : date;
  assert.ok(Number.isFinite(price) && price > 0, ticker);
  assert.deepEqual([quote.ticker, quote.price, quote.asOf], [ticker, price, close], ticker);
  if (kind === "operating") {
    const p = carried ? carriedPeers[ticker] : companies[ticker];
    assert.deepEqual([p.price, p.priceAsOf, p.carriedAsOf], [price, close, carried ? close : undefined], ticker);
    const own = companies[ticker];
    assert.deepEqual([own.price, own.priceAsOf, own.carriedAsOf], [quoteFor(ticker).price, date, undefined], ticker + " own figures");
  }
}
for (const ticker of ["AAPL", "APD", "DIS"]) {
  // Compare in shares, not millions. Allow only floating point conversions
  // of the options treasury-stock adjustment (less than a millionth of a share).
  const shares = rollingDcf(ticker, date).shares * 1e6;
  assert.ok(Math.abs(companies[ticker].dilutedShares - shares) < 1e-6, ticker + " diluted shares");
}
const universe = comparison(rows);
const chemicalRows = rows.filter(inChemicals);
const chemical = comparison(chemicalRows);
const specialty = rows.filter(r => r.country === "US" && r.group === "Specialty Chemicals" &&
  [r.evEbitda, r.growth, r.margin, r.leverage].every(Number.isFinite) &&
  r.evEbitda < 15 && r.growth > 0 && r.margin > 0.15 && r.leverage < 3);
const holdings = basket.map(ticker => ({
  ticker, price: closeFor(ticker),
  state: held.has(ticker) || entries.find(e => e.ticker === ticker).state === "covered-with-review" ? "review" : "open",
}));
// Every withheld member is published masked, citing its first filing; its close is still the dated quote (checked
// with every row above). A withheld outside peer has no row: it stays a saved peer quoted at this close.
assert.deepEqual(checkHeld(register, rows, date, store), []);

// A peer's enterprise value uses the unrounded share count and net claims.
// For Apple's before-SBC comparison both issuer and peers add back SBC.
const applePeers = ["MSFT", "GOOGL", "META", "AMZN", "NVDA"];
const disneyPeers = ["CMCSA", "NFLX", "FOXA", "LYV", "TKO"];
// Peers as the app seeds them: a carried issuer at its last good release (peer-multiples.json `carried`).
function implied(subject, peers, omit, lookup = ticker => carriedPeers[ticker] ?? companies[ticker]) {
  const sbc = subject === "AAPL";
  const inputs = ticker => {
    const p = lookup(ticker);
    assert.ok(!p.exclusion && p.price > 0 && p.dilutedShares > 0 && p.ebitda > 0 &&
      Number.isFinite(p.netDebtAndOtherClaims) && (!sbc || Number.isFinite(p.stockCompensation)), ticker);
    return { ...p, earnings: p.ebitda + (sbc ? p.stockCompensation : 0) };
  };
  const group = peers.filter(t => !lookup(t).exclusion);
  if (omit) assert.ok(group.includes(omit), "Missing comparison peer " + omit);
  const multiple = median(group.filter(t => t !== omit).map(t => {
    const p = inputs(t);
    return (p.price * p.dilutedShares + p.netDebtAndOtherClaims) / p.earnings;
  }));
  const p = inputs(subject);
  const ev = multiple * p.earnings;
  return { enterprise: ev / 1e6, price: (ev - p.netDebtAndOtherClaims) / p.dilutedShares };
}

// December 8 inputs from the same revision's reference/peer-multiples.json.
// Millions of diluted shares, claims, EBITDA and (Apple screen only) SBC.
// Use the frozen quote, never the candidate price or precomputed multiples.
const december = {
  APD: [222.693409, 13841.9, 4697.1], LIN: [459.083779, 24690, 13644],
  ECL: [280.467785, 12561.5, 3984.7], PPG: [220.9, 5771, 2796], SHW: [244.19163818853778, 11530.9, 4887.1],
  DIS: [1734.0397378880289, 51551.5484133683, 22102], CMCSA: [3551.006335, 72033, 33543],
  NFLX: [4143.1505015829125, 6909.441, 15957.058], FOXA: [428.36057266535266, 1811, 4406],
  LYV: [235.696543, 6296.374, 1606.56], TKO: [176.53778451901823, 3865.327, 1699.28],
  AAPL: [14532.182, -56824, 171486, 13789], MSFT: [7426.194552, -66836, 205322, 12556],
  GOOGL: [12578, -274210, 184971, 30409], META: [2556.241253, -10327, 104300, 26943],
  AMZN: [10948.342323555487, -181517, 185019, 19873], NVDA: [24322.75, -130888, 243280, 7675],
};
function frozen(ticker) {
  const [shares, claims, ebitda, sbc] = december[ticker];
  return { price: historicalRows.find(r => r.ticker === ticker).price, dilutedShares: shares * 1e6,
    netDebtAndOtherClaims: claims * 1e6, ebitda: ebitda * 1e6, stockCompensation: sbc == null ? null : sbc * 1e6 };
}
const gases = ["LIN", "ECL", "PPG", "SHW"];
assert.deepEqual([frozen("APD").price, frozen("DIS").price], [310.55, 133.07]);
assert.deepEqual([null, "LIN"].map(t => usd(implied("APD", gases, t, frozen).price)), ["$352.34", "$361.46"]);
assert.deepEqual([null, "LYV"].map(t => usd(implied("DIS", disneyPeers, t, frozen).price)), ["$172.57", "$118.05"]);
const priorApple = implied("AAPL", applePeers, null, frozen);
assert.deepEqual([Math.round(priorApple.enterprise), usd(priorApple.price)], [2404249, "$169.35"]);

function estimate(ticker, peers, omit) {
  const row = rows.find(r => r.ticker === ticker);
  if (held.has(ticker)) return { held: true, price: closeFor(ticker), carriedAsOf: row.carriedAsOf,
    dcf: usd(row.valuation?.dcf), peer: row.valuation?.evEbitda };
  assert.ok(row && row.kind === "operating", ticker);
  const dcf = rollingDcf(ticker, date).value;
  const peer = implied(ticker, peers).price;
  const without = implied(ticker, peers, omit).price;
  assert.equal(usd(row.valuation.dcf), usd(dcf), ticker);
  assert.equal(usd(row.valuation.evEbitda), usd(peer), ticker);
  const price = closeFor(ticker);
  const message = dcf === price && without === price ? "both estimates match the close" :
    dcf === price ? "the cash flow estimate matches the close" :
    without === price ? "the peer estimate matches the close" :
    Math.min(dcf, without) > price ? "both estimates sit above the close" :
    Math.max(dcf, without) < price ? "both estimates sit below the close" :
    "the estimates sit on opposite sides of the close";
  return { price, peer, dcf: usd(dcf), dcfValue: dcf, without: usd(without), message };
}
const apple = { ...appleScenarios(date), held: held.has("AAPL") };
// Each published issuer that can stand in for the Terminal's peer test is priced here, so a stand-in is checked every
// week, not only in the week a hold needs it.
const rolling = Object.fromEntries(subjects.ROLLING.filter(t => !held.has(t)).map(t => {
  const { peers, omit } = subjects.peerTest(t);
  return [t, estimate(t, peers, omit)];
}));
function peerSubject(preferred) {
  const subject = subjects.peerSubject(preferred);
  return { ...subject, search: subject.name, ...rolling[subject.ticker] };
}
// Desktop DCF editing and both workbooks run on Apple, or on the first published issuer whose edits the fixture prices.
const dcfTicker = subjects.dcf();
const desktop = dcfTicker === "AAPL" ? { ticker: "AAPL", ...apple } : { ticker: dcfTicker, ...editScenarios(dcfTicker, date) };
assert.equal(usd(desktop.base), usd(dcfTicker === "AAPL" ? rollingDcf("AAPL", date).value : rolling[dcfTicker].dcfValue));
// The bank editing journey runs on JPM, or if this release withholds it, on the next published bank.
const bankTicker = subjects.bank();
const rawBeta = ticker => median(peerGroups[ticker].tickers.map(t => betas[t]).map(b => (b.raw + (b.monthly?.raw ?? b.raw)) / 2));
function bankCost(raw, riskFree, premium) {
  const beta = Math.round((0.33 + 0.67 * raw) * 1000) / 1000;
  const cost = Math.min(0.14, Math.max(0.095, riskFree + beta * premium));
  return (100 * cost).toFixed(2) + "%";
}
assert.equal(bankCost((1.18 + 1.3255) / 2, 0.0501, 0.0423), "9.95%");

// A filing containment already shown as a carry reason is not listed twice in the inspector.
const checkKey = c => [c.kind, c.subject, c.report?.accession, c.split?.date].filter(Boolean).join("/");
function separateChecks(issuer) {
  const carried = new Set((issuer.carry?.reasons ?? []).filter(r => r.kind === "contained").map(r => checkKey(r.check)));
  return (issuer.checks ?? []).map(checkKey).filter(key => !carried.has(key));
}

module.exports = {
  usd, date, day: quoteDay(date), ordered, prices: ordered.map(t => usd(closeFor(t))),
  count: entries.length, universe, chemical, chemicalCount: chemicalRows.length, specialty: symbols(specialty).sort(),
  exposure: exposure(holdings), apd: estimate("APD", APD.tickers, "LIN"), dis: estimate("DIS", disneyPeers, "LYV"),
  apple, comps: implied("AAPL", applePeers), desktop, held, carries,
  // The Terminal journey leads with Air Products and the acceptance flows with Disney, each the other's stand-in first.
  terminalSubject: peerSubject("APD"), flowsSubject: peerSubject("DIS"), touch: subjects.touch(),
  heldFilings: Object.fromEntries(register.issuers.map(i => [i.ticker, i.events.map(e => e.event.accession)])),
  // Each contained issuer's failed checks (plan P4), by kind and subject.
  heldChecks: Object.fromEntries(register.issuers.map(i => [i.ticker, separateChecks(i)])),
  bank: { ticker: bankTicker, cost: bankCost(rawBeta(bankTicker), RISK_FREE_RATE_SNAPSHOT.value, EQUITY_RISK_PREMIUM.value) },
};
