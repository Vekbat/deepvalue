// Issuers the release on disk withholds pending SEC review (src/data/universe/pending-filings.json). A journey that
// edits or reconciles a valuation runs on its usual subject unless the release withholds it, then on the next named.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const register = JSON.parse(readFileSync(join(__dirname, "../../src/data/universe/pending-filings.json"), "utf8"));
const held = new Set(register.issuers.map((issuer) => issuer.ticker));

function published(...tickers) {
  const ticker = tickers.find((t) => !held.has(t));
  if (!ticker) throw new Error("Every journey subject is withheld pending SEC review: " + tickers.join(", "));
  return ticker;
}

module.exports = { held, published };
