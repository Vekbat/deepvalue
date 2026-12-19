// =============================================================================
// THE AI FILING READER'S BACKTEST (plan Q1): the reviewed December filings, read by the weekly reader and compared with
// the reviewer's own decisions (scripts/refresh/reviewedEvents.ts decemberReviews).
//
//   Dry run (the default; no key, no call to Anthropic):
//     SEC_CONTACT_EMAIL=you@example.com node --conditions=react-server --import tsx scripts/refresh/filingReaderBacktest.ts
//   collects each filing's 8-K and first exhibit from sec.gov, as the weekly SEC step does (cached in --dir, so a second
//   dry run is offline), and prints what a paid run would cost: at most (every read at its ceiling) and expected.
//
//   Paid (owner approval first; ANTHROPIC_API_KEY in the environment):
//     node --conditions=react-server --import tsx scripts/refresh/filingReaderBacktest.ts --confirm-spend --max-dollars 12
//   reads every filing through Message Batches with the weekly reader's models, prompts and checks, at most
//   --max-dollars by ceiling, decides each in code, and compares the decisions with the reviewer's. It exits 1 if the
//   reader published a filing the reviewer withheld or noted.
//
//   --all      every member 8-K and 8-K/A in the archive, not only the ones the weekly reader would read (adds the
//              earnings releases and filings a rule withholds, so the reader also faces the ones the reviewer withheld)
//   --dir D    where documents, reads and the report go (default .generated/filing-reader-backtest, ignored by Git)
//   --refetch  collect the documents again
//
// The filings are the 138 of the Dec 8-11, 2026 window as the SEC listed them (tests/refresh/fixtures/
// december-events-2026-12.json, each bound to its reviewed digest). Enterprise values are the saved ones
// (src/data/reference/peer-multiples.json, prices of Dec 11, 2026), as the weekly stage uses them. Nothing here writes
// to the repository's data, publishes or touches the ledger: spend is bounded by --max-dollars and the read ceilings.
// =============================================================================

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { digest } from "../../src/data/contentDigest";
import { RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import { BATCH_DISCOUNT, decidePackets, enterpriseValue, FilingPacket, FIRST_READ, followUpFor, prepare, readCeiling, readerFiling, readerRequest,
  RUN_CAP, screen, SECOND_READ, type FilingDecision, type ReaderReads, type SavedComparables } from "./filingReader";
import { readFilings } from "./filingReaderRun";
import { collectReaderPackets } from "./liveFilings";
import { isMember, workspaceTicker, type PendingEvent } from "./pendingFilings";
import { decemberReviews, type Disposition } from "./reviewedEvents";
import { EventEntry } from "./submissionWindow";
import { sdkBatches, type BatchClient } from "../memos/providers/anthropic";
import { monthOf } from "../memos/ledger";

/** The December window's session: the enterprise values and the decisions are as of its close. */
export const BACKTEST_SESSION = "2026-12-11";
const EVENTS = "tests/refresh/fixtures/december-events-2026-12.json";
const COMPARABLES = "src/data/reference/peer-multiples.json";

export interface BacktestFiling extends PendingEvent { reviewer: Disposition; sources: readonly (readonly [string, string])[] }

/**
 * The archive's filings the backtest reads: each member's 8-K or 8-K/A that no rule covers (the weekly reader's own
 * candidates, before the document screen), or with `all` every member 8-K and 8-K/A, with the reviewer's decision.
 */
export function backtestFilings(all = false): BacktestFiling[] {
  const { events } = z.object({ events: z.array(z.object({ symbol: z.string(), event: EventEntry })) }).parse(JSON.parse(readFileSync(EVENTS, "utf8")));
  const reviewed = new Map(decemberReviews.map(r => [r[0] + "/" + r[1], r]));
  return events.flatMap(({ symbol, event }) => {
    const ticker = workspaceTicker(symbol, event.cik);
    const row = reviewed.get(symbol + "/" + event.accession);
    if (!row || digest(event) !== row[3]) throw Error(symbol + " " + event.accession + " is not the reviewed filing");
    const read = all ? /^8-K(\/A)?$/.test(event.form) : readerFiling(event);
    return read && isMember(ticker) ? [{ symbol, ticker, event, reviewer: row[2], sources: row[4] }] : [];
  }).sort((a, b) => (a.symbol + "/" + a.event.accession).localeCompare(b.symbol + "/" + b.event.accession, "en-US"));
}

/**
 * Central assumptions of the cost estimate (docs/market-refresh.md): Claude tokens per o200k token, prompt, output, share
 * read twice. A second read now follows any material amount the first read leaves out or calls pending or another kind
 * of figure (filingReader.ts needsSecond): in the December candidates the pending deals, guidance, authorizations and
 * commitments, about 12 to 19 of 35, so 40% (20% to 60%) where the estimate of Dec 17 took 20%.
 */
export const CENTRAL = { claudePerO200k: 1.7, promptTokens: 2000, firstOutput: 2000, secondOutput: 4000, secondShare: 0.4 } as const;

/**
 * What reading `packets` costs at most (every read at its ceiling, every filing read twice) and as expected. A filing the
 * code's own scan withholds (an amount in another currency, no enterprise value) is not read and costs nothing.
 */
export function estimate(packets: readonly FilingPacket[], comparables: SavedComparables) {
  const withDocuments = packets.filter(p => !p.missing);
  const read = withDocuments.filter(p => !screen(prepare(p), enterpriseValue(p.ticker, comparables)).withhold);
  const rows = read.map(p => {
    const ev = enterpriseValue(p.ticker, comparables), prepared = prepare(p);
    const request = readerRequest(p, ev, prepared, FIRST_READ);
    // A second read's ceiling: the same documents, the larger model, its own output limit, and in its prompt every
    // material amount the scan finds (filingReader.ts followUpFor).
    const second = readCeiling(readerRequest(p, ev, prepared, SECOND_READ, followUpFor(screen(prepared, ev))), SECOND_READ);
    const input = (prepared.primaryTokens + Math.min(prepared.exhibitTokens, 20_000)) * CENTRAL.claudePerO200k + CENTRAL.promptTokens;
    const central = (input * FIRST_READ.price.input + CENTRAL.firstOutput * FIRST_READ.price.output) / 1e6 * BATCH_DISCOUNT +
      CENTRAL.secondShare * (input * SECOND_READ.price.input + CENTRAL.secondOutput * SECOND_READ.price.output) / 1e6 * BATCH_DISCOUNT;
    return { symbol: p.symbol, accession: p.event.accession, o200k: prepared.primaryTokens + prepared.exhibitTokens, truncated: prepared.truncated,
      first: readCeiling(request, FIRST_READ), second, central };
  });
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
  return { filings: rows.length, missing: packets.filter(p => p.missing).length, screened: withDocuments.length - read.length, rows,
    firstCeilings: sum(r => r.first), worstCase: sum(r => r.first + r.second), central: sum(r => r.central) };
}

export type Verdict = "agrees" | "stricter" | "unsafe";
/**
 * The reader's decision against the reviewer's. Unsafe: the reader published a filing the reviewer withheld or noted.
 * Stricter: it withheld or noted one the reviewer published, or withheld one the reviewer noted. Agrees otherwise.
 */
export function compare(decision: Pick<FilingDecision, "outcome">, reviewer: Disposition): Verdict {
  const held = reviewer === "withhold" ? 2 : reviewer === "filed-basis" ? 1 : 0;
  const read = decision.outcome === "withhold" ? 2 : decision.outcome === "note" ? 1 : 0;
  return read < held ? "unsafe" : read > held ? "stricter" : "agrees";
}

const money = (d: number) => "$" + d.toFixed(2);

function args(argv: readonly string[]) {
  const flag = (name: string) => argv.includes(name);
  const value = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const known = new Set(["--all", "--refetch", "--confirm-spend", "--dir", "--max-dollars"]);
  for (const a of argv) if (a.startsWith("--") && !known.has(a)) throw Error("Unknown option " + a);
  const max = Number(value("--max-dollars") ?? RUN_CAP);
  if (!Number.isFinite(max) || max <= 0 || max > 60) throw Error("--max-dollars must be more than 0 and at most 60");
  return { all: flag("--all"), refetch: flag("--refetch"), paid: flag("--confirm-spend"), dir: value("--dir") ?? join(".generated", "filing-reader-backtest"), max };
}

async function main() {
  const opt = args(process.argv.slice(2));
  mkdirSync(opt.dir, { recursive: true });
  const filings = backtestFilings(opt.all);
  const comparables = JSON.parse(readFileSync(COMPARABLES, "utf8")) as SavedComparables;
  const cached = join(opt.dir, opt.all ? "packets-all.json" : "packets.json");
  let packets: FilingPacket[];
  if (existsSync(cached) && !opt.refetch) packets = z.array(FilingPacket).parse(JSON.parse(readFileSync(cached, "utf8")));
  else {
    const contactEmail = z.email().safeParse(process.env.SEC_CONTACT_EMAIL);
    if (!contactEmail.success) throw Error("Set SEC_CONTACT_EMAIL to collect the documents from sec.gov (the SEC asks for a contact)");
    const client = new RefreshEdgarClient({ contactEmail: contactEmail.data, cacheDir: join(opt.dir, "sec"), minIntervalMs: 310, maxAttempts: 3 });
    packets = await collectReaderPackets(filings, client, FilingPacket);
    writeFileSync(cached, JSON.stringify(packets));
  }
  const want = new Set(filings.map(f => digest({ symbol: f.symbol, event: f.event })));
  if (packets.length !== want.size || packets.some(p => !want.has(p.eventDigest))) throw Error("The cached documents are for other filings: run with --refetch");
  // Whether each document is the one the reviewer read: its sec.gov address and hash among the decision's sources.
  const reviewed = new Map(filings.map(f => [digest({ symbol: f.symbol, event: f.event }), new Map(f.sources.map(([url, hash]) => [url, hash]))]));
  const unchanged = packets.flatMap(p => [p.primary, p.exhibit].filter(d => d !== undefined).map(d => reviewed.get(p.eventDigest)!.get(d!.url) === d!.sha256));

  const cost = estimate(packets, comparables);
  const lines = [
    `Filing reader backtest: ${filings.length} reviewed December filing(s)${opt.all ? " (every member 8-K and 8-K/A)" : " the weekly reader would read"}; ` +
      `${cost.filings + cost.screened} with documents, ${cost.missing} without` + (cost.screened ? `; ${cost.screened} withheld by the code's own scan without a read.` : "."),
    `Documents the reviewer's sources list with the same hash: ${unchanged.filter(Boolean).length} of ${unchanged.length}.`,
    `Cost at most ${money(cost.worstCase)} (every read at its ceiling, every filing read twice); first reads at most ${money(cost.firstCeilings)}; ` +
      `expected about ${money(cost.central)} (${CENTRAL.firstOutput} output tokens a first read, ${CENTRAL.secondShare * 100}% read again by Opus).`,
  ];
  writeFileSync(join(opt.dir, "estimate.json"), JSON.stringify({ ...cost, central: cost.central, assumptions: CENTRAL }, null, 2));
  console.log(lines.join("\n"));
  if (!opt.paid) {
    console.log(`Dry run: nothing was sent to Anthropic. With owner approval, run again with --confirm-spend --max-dollars ${Math.ceil(Math.min(60, cost.worstCase))} to read them.`);
    return;
  }

  if (process.env.DEEPVALUE_STOP === "true") throw Error("DEEPVALUE_STOP is true: nothing is sent");
  if (!process.env.ANTHROPIC_API_KEY?.trim()) throw Error("ANTHROPIC_API_KEY is not set: nothing is sent");
  const result = await runBacktest(filings, packets, comparables, opt.max, sdkBatches());
  writeFileSync(join(opt.dir, "reads.json"), JSON.stringify(result.reads, null, 2));
  writeFileSync(join(opt.dir, "decisions.json"), JSON.stringify(result.decisions, null, 2));
  writeFileSync(join(opt.dir, "report.json"), JSON.stringify(result.report, null, 2));
  writeFileSync(join(opt.dir, "report.md"), ["| Filing | Items | Reviewer | Reader | Rule | Verdict |", "|---|---|---|---|---|---|",
    ...result.report.map(r => `| ${r.symbol} ${r.accession} | ${r.items} | ${r.reviewer} | ${r.outcome} | ${r.rule} | ${r.verdict} |`)].join("\n") + "\n");
  const { reads } = result, count = (v: Verdict) => result.report.filter(r => r.verdict === v).length;
  console.log(`Spent ${money(reads.spend.dollars)} by the API's usage` + (reads.spend.unknown.requests ? `, and ${reads.spend.unknown.requests} read(s) of unknown billing (up to ${money(reads.spend.unknown.dollars)})` : "") + ".");
  console.log(`Agrees ${count("agrees")}, stricter ${count("stricter")}, unsafe ${count("unsafe")}. Report: ${join(opt.dir, "report.md")}`);
  if (count("unsafe")) process.exitCode = 1;
}

/**
 * The paid part of a backtest: every filing's documents read through `batches` with the weekly reader's models, prompts
 * and checks, at most `max` dollars by ceiling, each decided in code (filingReader.ts decidePackets) and judged against
 * the reviewer's decision. Any 8-K's packet is read, so `--all` faces the filings no weekly run reads.
 */
export async function runBacktest(filings: readonly BacktestFiling[], packets: readonly FilingPacket[], comparables: SavedComparables, max: number,
  batches: BatchClient, now: () => Date = () => new Date()) {
  const byDigest = new Map(filings.map(f => [digest({ symbol: f.symbol, event: f.event }), f]));
  if (packets.length !== byDigest.size || packets.some(p => !byDigest.has(p.eventDigest))) throw Error("The documents are for other filings");
  const start = now().getTime();
  const reads: ReaderReads = await readFilings({ session: BACKTEST_SESSION, retry: [], packets }, comparables, max, batches, {
    now, first: new Date(start + 120 * 60_000), second: new Date(start + 240 * 60_000), minimumToSendMs: 15 * 60_000,
    batch: { now, cancelGraceMs: 10 * 60_000 }, run: String(Math.floor(start / 1000)), attempt: "1", month: monthOf(now()),
  });
  const decisions = decidePackets(packets, reads.reads, reads.skipped, t => enterpriseValue(t, comparables), BACKTEST_SESSION);
  const report = decisions.map(d => {
    const f = byDigest.get(d.eventDigest)!;
    return { symbol: d.symbol, accession: d.accession, items: f.event.items.join(" "), reviewer: f.reviewer, outcome: d.outcome, rule: d.rule,
      retry: d.retry, note: d.note, verdict: compare(d, f.reviewer) };
  });
  return { reads, decisions, report };
}

if (process.argv[1]?.endsWith("filingReaderBacktest.ts")) {
  // CommonJS to tsx: no top-level await. Only an error's message is printed, never a request or a key.
  main().catch((error: unknown) => {
    console.error("Filing reader backtest: " + (error instanceof Error ? error.message.slice(0, 300) : "failed"));
    process.exitCode = 2;
  });
}
