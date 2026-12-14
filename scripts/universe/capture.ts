/**
 * Saves a snapshot of each company in the universe from SEC EDGAR.
 *
 *   npm run universe:capture                 every pending company not yet captured
 *   npm run universe:capture -- --force      every company with a model, again
 *   npm run universe:capture -- HCA KO       only these, again
 *   npm run universe:capture -- --from-cache HCA KO
 *                                            only these, from the SEC responses already cached: no new
 *                                            requests where the cache has them, so a mapping change is
 *                                            applied to the same filings the saved data was built from
 *   npm run universe:capture -- --new-filings
 *                                            only the companies that have filed a 10-K or 10-Q since their snapshot
 *                                            (the SEC's list of each one's filings, one request a company), those
 *                                            whose last capture did not reach the period they had filed for (the
 *                                            SEC's facts lagged), and any not yet captured; with names, only those
 *   … --record FILE                          also write what was captured, and why, to FILE (JSON)
 *
 * A company already captured is skipped unless it is
 * named or --force is given. The quote already saved with a company is kept, and
 * so is a share split the snapshot was restated for after its latest balance
 * sheet (scripts/universe/prices.ts applies those; a capture reads the filings,
 * still on the old basis, so the split is applied again: SanDisk's 8-for-1).
 * The manifest records when each was captured; the report (universe:report)
 * decides its state. Needs SEC_CONTACT_EMAIL in .env.local.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanyFinancials } from "../../src/data/model";
import { EdgarClient, RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import { EdgarProvider, type SubmissionsJson } from "../../src/data/providers/edgar/provider";
import { DEMO_DIR, readManifest, writeManifest } from "./manifest";
import { carrySplits, filedPeriodNotInData } from "./refreshLib";
import { filingsAtClose, periodic, type FilingWindow } from "../../src/data/providers/edgar/eligibility";
import { isSession, lastSession, shift } from "../../src/data/reference/exchangeCalendar";
import { latestSettledMarketSession } from "../refresh/marketData";

/** How old a cached list of a company's filings may be for the new-filings check: the age the provider reads it at. */
const SUBMISSIONS_MAX_AGE = 12 * 3600 * 1000;

/** A client that serves every response already cached, whatever its age: a re-capture on the filings saved before. */
class CachedClient extends EdgarClient {
  constructor(options: ConstructorParameters<typeof EdgarClient>[0]) {
    super({ ...options, maxAttempts: 1, fetchImpl: async () => { throw Error("Uncached SEC request"); } });
  }

  override getJson<T>(url: string): Promise<T> {
    return super.getJson<T>(url, Number.MAX_SAFE_INTEGER);
  }
  override getText(url: string): Promise<string> {
    return super.getText(url, Number.MAX_SAFE_INTEGER);
  }
}

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const newFilings = args.includes("--new-filings");
  const recordAt = args.includes("--record") ? args[args.indexOf("--record") + 1] : null;
  const named = new Set(args.filter((a, i) => !a.startsWith("--") && !["--record", "--date", "--events"].includes(args[i - 1])).map(a => a.toUpperCase()));
  const session = args.includes("--date") ? args[args.indexOf("--date") + 1] : latestSettledMarketSession(new Date());
  if (!session || !isSession(session)) throw Error("Expected a filing cutoff session");
  const reviewedEvents: FilingWindow["reviewedEvents"] = args.includes("--events")
    ? JSON.parse(await readFile(args[args.indexOf("--events") + 1], "utf8")) : [];
  const since = new Map<string, string>();
  const windowFor = (ticker: string): FilingWindow => ({
    session, previousSession: since.get(ticker) ?? lastSession(shift(session, -7)), reviewedEvents,
  });

  const manifest = await readManifest();
  const Client = args.includes("--from-cache") ? CachedClient : RefreshEdgarClient;
  const client = new Client({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR });
  const provider = new EdgarProvider(client);
  const why = new Map<string, string>();
  const checkFailed: string[] = [];
  let todo = manifest.entries.filter((entry) => {
    if (named.size > 0 && !newFilings) return named.has(entry.ticker);
    if (named.size > 0 && !named.has(entry.ticker)) return false;
    // A company too new to have filed an annual report is looked at again for new filings: it may have filed one since.
    if (entry.state === "not-covered") return newFilings && Boolean(entry.reason?.startsWith("Too new"));
    return force || newFilings || !entry.capturedAt;
  });
  if (named.size && todo.length !== named.size) throw Error("Requested capture is outside the eligible universe");
  const deferred: string[] = [];
  if (newFilings || force || named.size) {
    // One request a company for its list of filings (the same request the capture makes first, so it is cached for it).
    const due: typeof todo = [];
    for (const entry of todo) {
      if (!entry.capturedAt || entry.state === "not-covered") {
        why.set(entry.ticker, entry.capturedAt ? "too new last time: looked at again" : "not captured yet");
        due.push(entry);
        continue;
      }
      try {
        const saved = JSON.parse(await readFile(`${DEMO_DIR}${entry.ticker}.json`, "utf8")) as { financials: CompanyFinancials; quote?: { asOf: string } };
        if (saved.financials.identity.cik !== entry.cik || saved.financials.identity.ticker !== entry.ticker) throw Error("Snapshot identity mismatch");
        if (saved.quote?.asOf) since.set(entry.ticker, saved.quote.asOf);
        const submissions = await client.getJson<SubmissionsJson & { cik: string }>(`https://data.sec.gov/submissions/CIK${entry.cik.padStart(10, "0")}.json`, SUBMISSIONS_MAX_AGE);
        if (String(submissions.cik).padStart(10, "0") !== entry.cik) throw Error("SEC issuer mismatch");
        const selected = filingsAtClose(submissions, windowFor(entry.ticker));
        deferred.push(...selected.deferred.map(f => entry.ticker + " " + f.accession));
        const cited = new Set(saved.financials.filings.map(f => f.accession));
        if (selected.deferred.some(f => cited.has(f.accession))) throw Error("Saved facts include an ineligible accession");
        const latest = [...selected.accepted.values()].find(f => periodic.test(f.form));
        const filing = selected.changes[0] ?? (latest && !cited.has(latest.accession) ? latest : undefined);
        const lag = filedPeriodNotInData(saved.financials);
        if (filing || lag || force || !newFilings) {
          why.set(entry.ticker, filing ? `${filing.form} filed ${filing.filed} (${filing.accession})` : lag ? `the SEC's facts lagged its filing last time (${lag})` : "requested");
          due.push(entry);
        }
      } catch (error) {
        checkFailed.push(`${entry.ticker} (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    console.log(`${todo.length} companies checked for new filings; ${due.length} have filed since their snapshot or are new`);
    if (checkFailed.length) console.log(`  could not check ${checkFailed.length}: ${checkFailed.join(", ")}`);
    todo = due;
  }
  console.log(`${todo.length} companies to capture`);
  const record = { captured: [] as { ticker: string; why: string }[], failed: [] as string[], splits: [] as string[], checkFailed, deferred };
  if (checkFailed.length) {
    if (recordAt) await writeFile(recordAt, JSON.stringify(record) + "\n");
    throw Error("Incomplete SEC filing checks");
  }
  const staged = new Map<string, string>();

  let done = 0;
  let failed = 0;
  for (const entry of todo) {
    let financials: CompanyFinancials;
    try {
      financials = await provider.getFinancials(entry.ticker, windowFor(entry.ticker));
      if (financials.identity.cik !== entry.cik) throw Error("SEC issuer changed");
      const lag = filedPeriodNotInData(financials);
      if (lag) throw Error(lag);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      entry.flags = [...(entry.flags ?? []).filter((f) => !f.startsWith("capture failed")), `capture failed: ${message}`];
      // A company listed so recently that it has filed no annual report yet has no history to model.
      if (/No annual reports/.test(message)) {
        entry.state = "not-covered";
        entry.reason = "Too new: it has not yet filed an annual report, and the models start from at least three years of filed history.";
      }
      console.log(`${entry.ticker.padEnd(6)} FAILED: ${message}`);
      record.failed.push(`${entry.ticker}: ${message}`);
      continue;
    }
    const path = `${DEMO_DIR}${entry.ticker}.json`;
    let quote: { asOf?: string } | null = null;
    let previous: CompanyFinancials | null = null;
    try {
      const saved = JSON.parse(await readFile(path, "utf8")) as { quote?: { asOf?: string } | null; financials?: CompanyFinancials };
      quote = saved.quote ?? null;
      previous = saved.financials ?? null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    // A split the saved snapshot was restated for, still after the new latest balance sheet, is applied again.
    for (const { split, restated } of carrySplits(previous, financials, quote?.asOf ?? new Date().toISOString().slice(0, 10))) {
      const line = `${entry.ticker} ${split.numerator}:${split.denominator} effective ${split.date}: ${restated} figures restated again`;
      record.splits.push(line);
      console.log(`${entry.ticker.padEnd(6)} split kept: ${line}`);
    }
    record.captured.push({ ticker: entry.ticker, why: why.get(entry.ticker) ?? (force ? "forced" : named.size ? "named" : "not captured yet") });
    staged.set(path, `${JSON.stringify({ financials, quote })}\n`);
    entry.capturedAt = new Date().toISOString();
    entry.fiscalYearEnd = financials.identity.fiscalYearEnd ?? entry.fiscalYearEnd ?? null;
    entry.flags = (entry.flags ?? []).filter((f) => !f.startsWith("capture failed"));
    // It has filed an annual report now: the report decides its state.
    if (entry.state === "not-covered" && entry.reason?.startsWith("Too new")) {
      entry.state = "pending";
      delete entry.reason;
    }
    done += 1;
  }
  if (recordAt) await writeFile(recordAt, JSON.stringify(record, null, 1) + "\n");
  if (failed) throw Error(failed + " SEC captures failed, no snapshots updated");
  for (const [path, content] of staged) await writeFile(path, content);
  await writeManifest(manifest);
  console.log(done + " captured; " + deferred.length + " after-close filings deferred");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
