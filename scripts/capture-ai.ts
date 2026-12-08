/**
 * Saves real outputs of the Claude features into src/ai/saved/examples.json, so
 * a copy of the app with no API key can show what they produce.
 *
 *   npm run ai:capture              the default companies
 *   npm run ai:capture -- HCA KO    only these
 *
 * Needs ANTHROPIC_API_KEY in .env.local. Calls the model once for the
 * extraction example and once per company for its memo. Nothing saved is
 * edited afterwards: what is in the file is what the model returned, with the
 * app's own check of it.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { aiConfigured } from "../src/ai/client";
import { extractDeal } from "../src/ai/extractDeal";
import { writeMemo } from "../src/ai/writeMemo";
import { toHistoricalFinancials } from "../src/data/model";
import { loadSnapshot } from "../src/data/providers/demo";
import { EQUITY_RISK_PREMIUM, RISK_FREE_RATE_SNAPSHOT, industryBetaForSic } from "../src/data/reference";
import { memoFacts } from "../src/workspace/memoFacts";
import { defaultInputs, evaluate } from "../src/workspace/model";
import { peerFigures } from "../src/workspace/peers";
import { compsFor, precedentsFor } from "../src/workspace/relative";
import { periodLabel } from "../src/workspace/tables/statements";

const FILE = fileURLToPath(new URL("../src/ai/saved/examples.json", import.meta.url));
const DEFAULT_TICKERS = ["HCA", "AAPL", "KO", "COST", "CAT"];

/** An announcement invented for the example: the companies and the figures are made up. */
const EXAMPLE_ANNOUNCEMENT = `NORTHFIELD, Ill., March 4, 2025 - Harbor Industrial Corp. ("Harbor") today announced that it has entered into a definitive agreement to acquire Meridian Flow Systems, Inc. ("Meridian"), a maker of precision pumps and valves, for $42.50 per share in cash. The transaction represents a total enterprise value of approximately $3.2 billion, including the assumption of $410 million of net debt.

The offer represents a premium of 34% to Meridian's closing share price on March 3, 2025, the last trading day before this announcement.

Meridian generated revenue of $1,180 million and adjusted EBITDA of $236 million in fiscal year 2024. Harbor expects the acquisition to add to its adjusted earnings per share in the first full year after closing and to yield annual cost savings of about $60 million by the third year.

The boards of directors of both companies have approved the transaction, which is expected to close in the third quarter of 2025, subject to approval by Meridian's shareholders and customary regulatory clearances.`;

async function main(): Promise<void> {
  if (!aiConfigured()) {
    console.log("No Anthropic API key is set. Put ANTHROPIC_API_KEY in .env.local, then run: npm run ai:capture");
    process.exitCode = 2;
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const saved = JSON.parse(await readFile(FILE, "utf8")) as { about: string; extraction: unknown; memos: Record<string, unknown> };
  const requested = process.argv.slice(2).map((arg) => arg.toUpperCase());
  const tickers = requested.length > 0 ? requested : DEFAULT_TICKERS;

  if (requested.length === 0) {
    const extraction = await extractDeal(EXAMPLE_ANNOUNCEMENT);
    if (extraction.ok) {
      saved.extraction = { text: EXAMPLE_ANNOUNCEMENT, checked: extraction.value.checked, model: extraction.value.model, savedOn: today };
      console.log(`extraction example: ${extraction.value.checked.verified} of ${extraction.value.checked.stated} figures found in the text`);
    } else {
      console.log(`extraction example: no answer (${extraction.kind}): ${extraction.message}`);
      process.exitCode = 1;
    }
  }

  for (const ticker of tickers) {
    const company = (await loadSnapshot(ticker)).financials;
    const financials = toHistoricalFinancials(company);
    const industry = industryBetaForSic(company.identity.sic);
    // What a stranger sees on opening the company: saved data, no price, starting assumptions.
    const defaults = defaultInputs(financials, null, {
      riskFreeRate: RISK_FREE_RATE_SNAPSHOT.value,
      equityRiskPremium: EQUITY_RISK_PREMIUM.value,
      industryBeta: industry.beta.beta,
      industryDebtToEquity: industry.beta.debtToEquity,
    });
    const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
    const subject = peerFigures(financials, company.identity.name, income ? periodLabel(income) : "Latest");
    const facts = memoFacts({
      company,
      subject,
      quote: null,
      inputs: defaults.inputs,
      results: evaluate(financials, null, defaults.inputs),
      comps: compsFor(subject, defaults.inputs, {}),
      precedents: precedentsFor(subject, [], null),
      notes: defaults.notes,
    });
    const memo = await writeMemo({ company: company.identity.name, ticker, asOf: today, facts });
    if (memo.ok) {
      saved.memos[ticker] = { memo: memo.value.memo, check: memo.value.check, model: memo.value.model, savedOn: today };
      const { figures, unsupported } = memo.value.check;
      console.log(`${ticker}: memo saved; ${figures} figures, ${unsupported.length} not in the facts${unsupported.length > 0 ? ` (${unsupported.join(", ")})` : ""}`);
    } else {
      console.log(`${ticker}: no memo (${memo.kind}): ${memo.message}`);
      process.exitCode = 1;
    }
  }

  await writeFile(FILE, `${JSON.stringify(saved, null, 2)}\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
