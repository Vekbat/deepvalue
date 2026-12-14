import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { sha } from "../../src/data/contentDigest";
import { sessions } from "../../src/data/reference/exchangeCalendar";
import { betaHistoryRequest, INDEX } from "../universe/betas";
import { Run } from "./contract";
import {
  createYahooMarketProvider, latestSettledMarketSession, marketQuote, usMarketSecurity,
  type DailyMarketProvider, type MarketHistory, type StagedMarketQuote,
} from "./marketData";
import { controls, approvedPublicFeeds } from "./policy";
import { Transient } from "./sources";

type Fixture = { provider: DailyMarketProvider; sleep(ms: number): Promise<void>; now(): Date };
type Failure = { ticker: string; reason: string };
export type MarketCapture = {
  session: string; expected: number; attempted: number; fresh: number; benchmark: boolean;
  failures: Failure[]; missing: string[]; stopped: string | null; retryable: boolean;
  complete: boolean; directory: string | null; indexDigest: string | null;
};

function outputDirectory(env: NodeJS.ProcessEnv) {
  if (env.GITHUB_ACTIONS && !env.RUNNER_TEMP) throw Error("Missing runner temp");
  const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
  const temp = env.RUNNER_TEMP ?? tmpdir();
  if (!isAbsolute(temp)) throw Error("Expected an absolute temp directory");
  const parent = realpathSync(temp);
  if (parent === root || parent.startsWith(root + sep)) throw Error("Temp inside checkout");
  if (!env.RUNNER_TEMP) return mkdtempSync(join(parent, "market-capture-"));
  const dir = join(parent, "market-capture");
  mkdirSync(dir, { mode: 0o700 });
  return dir;
}

// Do not propagate URLs, transport errors, response text or environment values into reports.
function failureReason(error: unknown) {
  if (error instanceof Transient) return "temporarily unavailable after bounded requests";
  const message = error instanceof Error ? error.message : "";
  if (/HTTP (401|403)\.$/.test(message)) return "access denied";
  if (/returned no history/.test(message)) return "no history";
  if (/missing expected close/.test(message)) return "missing daily close";
  if (/split|share basis/.test(message)) return "split requires reconciliation";
  if (/metadata/.test(message)) return "invalid market metadata";
  return "invalid or unavailable history";
}

// Capture once per symbol. Both the quote and regression input use the identical
// five-year history. Do not substitute saved closes, including for a missing index.
export async function captureMarket(run: Run, tickers: readonly string[], expected: number,
  env: NodeJS.ProcessEnv = process.env, fixture?: Fixture): Promise<MarketCapture | null> {
  if (!controls(env).live || (run.mode !== "weekly" && run.mode !== "dry-run")) return null;
  const { session } = Run.parse(run);
  if (!tickers.length || tickers.length !== expected || new Set(tickers).size !== expected ||
      tickers.some(t => !/^[A-Z][A-Z0-9-]{0,9}$/.test(t))) throw Error("Invalid market universe");
  const symbols = [INDEX, ...tickers.slice().sort()];
  const report: MarketCapture = {
    session, expected, attempted: 0, fresh: 0, benchmark: false, failures: [], missing: symbols,
    stopped: null, retryable: false, complete: false, directory: null, indexDigest: null,
  };
  const now = fixture?.now ?? (() => new Date());
  const pause = fixture?.sleep ?? sleep;
  if ((env.REFRESH_COLLECT_MARKET ?? "true") !== "true") return { ...report, stopped: "Market collection disabled" };
  if (!approvedPublicFeeds.has("Yahoo Finance")) return { ...report, stopped: "Yahoo Finance collection disabled" };
  try {
    if (session > latestSettledMarketSession(now())) return { ...report, stopped: "Target close has not settled" };
    sessions(betaHistoryRequest(usMarketSecurity(INDEX), session).from, session);
  } catch {
    return { ...report, stopped: "Unsupported market calendar window" };
  }

  const provider = fixture?.provider ?? createYahooMarketProvider();
  const files: Record<string, string> = {};
  const quotes: Record<string, StagedMarketQuote> = {};
  const retrieved: Record<string, string> = {};
  let consecutiveFailures = 0;
  const deadline = now().getTime() + 30 * 60_000;
  try {
    const dir = outputDirectory(env);
    report.directory = basename(dir);
    const save = (name: string, value: unknown) => {
      const bytes = JSON.stringify(value);
      writeFileSync(join(dir, name), bytes, { flag: "wx", mode: 0o400 });
      return sha(bytes);
    };
    for (const ticker of symbols) {
      if (report.attempted) await pause(300);
      if (now().getTime() >= deadline) {
        report.stopped = "Market collection deadline reached";
        report.retryable = true;
        break;
      }
      const request = betaHistoryRequest(usMarketSecurity(ticker), session);
      report.attempted++;
      let history: MarketHistory;
      let quote: StagedMarketQuote;
      try {
        history = await provider.history(request);
        if (history.provider !== "Yahoo Finance" || (ticker === INDEX && history.firstSession > request.from))
          throw Error("Invalid market metadata");
        quote = marketQuote(request, history);
      } catch (error) {
        const reason = failureReason(error);
        report.failures.push({ ticker, reason });
        report.retryable ||= error instanceof Transient;
        // The transport has already retried up to three times. Respect outstanding
        // Retry-After instructions across symbols, including delays beyond its budget.
        if (reason === "access denied" || (error instanceof Transient && error.retryAfter > 0) || ++consecutiveFailures >= 3) {
          report.stopped = "Further market requests suspended after provider failures";
          break;
        }
        continue;
      }
      consecutiveFailures = 0;
      const name = "market-" + (ticker === INDEX ? "_GSPC" : ticker) + ".json";
      files[name] = save(name, history);
      quotes[ticker] = quote;
      retrieved[ticker] = now().toISOString();
    }
    files["quotes.json"] = save("quotes.json", quotes);
    const complete = Object.keys(quotes).length === symbols.length;
    // Only a complete capture receives a replay index. Bind the file hashes to
    // the exact checkout, saved snapshot, target week and collection timestamps.
    report.indexDigest = save(complete ? "index.json" : "partial.json",
      { schema: 1, run, complete, symbols, files, retrieved });
    report.complete = complete;
  } catch {
    report.stopped = "Unable to create or finish temporary market capture";
  }
  report.missing = symbols.filter(t => !quotes[t]);
  report.benchmark = Boolean(quotes[INDEX]);
  report.fresh = Object.keys(quotes).length - Number(report.benchmark);
  return report;
}

export function marketSummary(market: MarketCapture | null) {
  if (!market) return ["Live market collection off"];
  return [
    "Yahoo Finance " + market.session + " · " + market.fresh + "/" + market.expected +
      " fresh closes and beta histories · " + INDEX + " " + (market.benchmark ? "verified" : "missing"),
    ...market.failures.map(f => " - " + f.ticker + " · " + f.reason),
    ...(market.stopped ? [market.stopped] : []),
    ...(market.missing.length ? ["Missing market inputs · " + market.missing.join(", ")] : []),
  ];
}
