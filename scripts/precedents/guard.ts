/**
 * The check every precedent script makes before it overwrites a saved file.
 *
 * A candidate can fail two ways. It can fail verification (the filing does not carry the price, a multiple's words
 * do not state the figure): it is dropped, with the reason, and the file is rebuilt without it. Or the SEC can fail
 * to answer (an outage, a rate limit, a timeout, an error page): the candidate says nothing about the deal, and a
 * file rebuilt from the answers that did come would lose deals that are still good. A run that hit the second kind
 * of failure writes nothing and exits 1. So does a run whose result has fewer deals than the saved file without a
 * verification reason (or a listed drop) for each deal it lost, and one that rebuilds a saved file as empty.
 */
import { readFile } from "node:fs/promises";
import { EdgarNotFoundError, type EdgarClient } from "../../src/data/providers/edgar/client";
import { ProviderUnavailableError } from "../../src/data/providers/types";

/** What a script's main reads from outside, so a test can give it a client that fails, and a file of its own. */
export interface BuildDeps {
  client?: Pick<EdgarClient, "getJson" | "getText">;
  path?: string;
  findingsPath?: string;
}

export interface DealId {
  target: string;
  acquirer: string;
}

const keyOf = (deal: DealId): string => `${deal.target}|${deal.acquirer}`.toLowerCase();

/**
 * True when the error is the SEC not answering rather than the filing failing a check: the client's unavailable
 * errors (an outage, a rate limit, no connection), a timeout, and a 200 reply that is not the JSON asked for (an
 * error page). A 404 is not: the address has no document, which the script reports as that candidate's drop.
 */
export function isTransportError(error: unknown): boolean {
  if (error instanceof EdgarNotFoundError) return false;
  if (error instanceof ProviderUnavailableError) return true;
  if (error instanceof Error) return error.name === "TimeoutError" || error.name === "AbortError" || (error instanceof SyntaxError && /JSON/i.test(error.message));
  return false;
}

/** The deals in a saved file (a list, or a library's "deals"); none when there is no file yet. */
export async function savedDeals(path: string): Promise<DealId[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`The saved file ${path} cannot be read, so it is not overwritten: ${error instanceof Error ? error.message : String(error)}`);
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { deals?: unknown }).deals;
  return Array.isArray(list) ? (list as DealId[]) : [];
}

export interface RunResult {
  /** The deals saved now. */
  saved: DealId[];
  /** The deals this run verified. */
  deals: DealId[];
  /** Every drop: the lists the script keeps (with a reason) and this run's own verification failures. */
  dropped: (DealId & { reason?: string })[];
  /** The SEC failures that stopped the run, each with its candidate. */
  transport: string[];
  /** Whether the run replaces the saved deals (false for --add, which only appends). */
  replaces?: boolean;
}

/** Why the saved file must not be overwritten; empty when it may be. */
export function refusals({ saved, deals, dropped, transport, replaces = true }: RunResult): string[] {
  const problems: string[] = [];
  if (transport.length > 0) {
    // The run stopped there, so the deals it did not reach are missing for that reason alone: nothing else is worth saying.
    return [`The SEC did not answer for ${transport.length === 1 ? "a request" : `${transport.length} requests`}, so the result is incomplete: ${transport.join("; ")}`];
  }
  if (replaces && saved.length > 0) {
    const kept = new Set(deals.map(keyOf));
    const lost = saved.filter((deal) => !kept.has(keyOf(deal)));
    const unexplained = lost.filter((deal) => !dropped.some((drop) => keyOf(drop) === keyOf(deal) && (drop.reason ?? "").trim() !== ""));
    if (unexplained.length > 0) problems.push(`${unexplained.length} saved deal${unexplained.length === 1 ? " is" : "s are"} neither in the result nor dropped with a reason: ${unexplained.map((deal) => `${deal.target} / ${deal.acquirer}`).join("; ")}`);
    if (deals.length === 0) problems.push(`The result has no deals, and ${saved.length} are saved. If every deal truly failed verification, the filings are not being read; check one by hand.`);
  }
  return problems;
}

/** Prints the refusals and marks the run failed. Returns true when the file may be written. */
export function mayWrite(result: RunResult): boolean {
  const problems = refusals(result);
  if (problems.length === 0) return true;
  for (const problem of problems) console.error(`Not written: ${problem}`);
  console.error("The saved file is left as it is. Run again once the SEC answers (responses already read are cached).");
  process.exitCode = 1;
  return false;
}
