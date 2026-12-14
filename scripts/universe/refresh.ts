/**
 * Legacy in-place diagnostic. Friday automation uses scripts/refresh/run.ts instead. Runs the steps the
 * coverage runbook's integration uses, in its order, then says what changed:
 *
 *   1. members     (with --members) the index's membership, from its public list and the SEC's ticker list
 *   2. capture     only the companies that have filed a 10-K or 10-Q since their snapshot, and any not yet captured;
 *                  each keeps its saved quote and any share split it was restated for (capture.ts --new-filings)
 *   3. text        the figures read by hand from filings' text (src/data/sector/text): which a newer filing has made
 *                  stale. They are read by hand, so they are listed, not re-read
 *   4. gates       the report on the new statements: every company's data gates (report.ts)
 *   5. peers       proposals only: a company with no set, or the rule's own, gets the rule's; a reviewed set is never
 *                  changed (peers.ts --propose)
 *   6. prices      every price at one day's close, and splits since the latest balance sheet (prices.ts)
 *   7. betas       regression betas for every company and peer (betas.ts)
 *   8. multiples   the peer multiples and the kinds' peer figures, the parts companies after the insurers they are
 *                  benchmarked on (peer-multiples.ts)
 *   9. lens        the cross-check views' filed figures: the captive finance arms and the utilities' dividends, with
 *                  the industrial peers' multiples just written (lens-figures.ts)
 *  10. report      the report again, on the new prices, betas and multiples: each company's state (report.ts)
 *  11. share       the share image's figures (share-figures.ts)
 *  12. memos       check the saved memo evidence and rebuild local briefs without inference
 *
 * Then files whose only change is a run's stamp (retrievedAt, capturedAt, written) are put back, and a summary lists
 * what was captured and why, stale text figures, gates, peers, prices, betas, and every company whose state changed
 * or whose value moved more than the threshold.
 *
 *   npx tsx --env-file=.env.local scripts/universe/refresh.ts [options]
 *     --members            refresh the membership first (reads the index's public list)
 *     --force              capture every company again, not only those with new filings
 *     --from-cache         cache only for SEC capture. Other steps can still write files
 *     --only T1 T2 …       only these companies for capture, prices and betas (the rest of the steps read saved data)
 *     --skip a,b           leave out steps by name (a dry run without the price source: --skip prices,betas)
 *     --date YYYY-MM-DD    the price date (default: the latest close)
 *     --threshold 0.1      a value moving more than this share is listed (default 10%)
 *     --summary FILE       write the summary as JSON;  --markdown FILE  and as Markdown (a pull request's body)
 *
 * The SEC is reached only by members and capture, through the app's EDGAR client (its pacing and User-Agent);
 * prices and betas read Yahoo Finance's public chart data; the rest read saved files. A step that talks to the SEC
 * counts the responses it fetched (new files in the EDGAR cache). Needs SEC_CONTACT_EMAIL (in .env.local) for
 * members and capture; no other step is given it.
 */

import { requirePublicMarketFeed } from "../refresh/marketData";
import { unresolvedStale, validateDisclosures } from "../refresh/disclosures";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CompanyFinancials } from "../../src/data/model";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { DEMO_DIR, readManifest } from "./manifest";
import { movesBetween, sameButStamps, textFiguresIn, type CompanyValue, type Moves, type StaleTextFigure, type TextFigure } from "./refreshLib";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TSX = join(ROOT, "node_modules", ".bin", "tsx");
const TEXT_DIR = join(ROOT, "src", "data", "sector", "text");
const BETAS = join(ROOT, "src", "data", "reference", "betas.json");
/** What the refresh may change, for the stamp check and the list of files changed. */
const DATA_PATHS = ["src/data"];

export const STEPS = ["members", "capture", "text", "gates", "peers", "prices", "betas", "multiples", "lens", "report", "share", "memos"] as const;
export type StepName = (typeof STEPS)[number];

export interface RefreshOptions {
  members: boolean;
  force: boolean;
  fromCache: boolean;
  only: string[] | null;
  skip: Set<StepName>;
  date: string | null;
  threshold: number;
  summaryAt: string | null;
  markdownAt: string | null;
}

export function parseOptions(args: string[]): RefreshOptions {
  const valueOf = (flag: string): string | null => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? null) : null);
  const onlyAt = args.indexOf("--only");
  let only: string[] | null = null;
  if (onlyAt >= 0) {
    // The tickers after --only, up to the next option.
    const rest = args.slice(onlyAt + 1);
    const end = rest.findIndex((a) => a.startsWith("--"));
    only = (end < 0 ? rest : rest.slice(0, end)).map((a) => a.toUpperCase());
  }
  const skip = new Set((valueOf("--skip") ?? "").split(",").filter(Boolean) as StepName[]);
  for (const step of skip) if (!STEPS.includes(step)) throw new Error(`Unknown step "${step}": the steps are ${STEPS.join(", ")}.`);
  const threshold = Number(valueOf("--threshold") ?? 0.1);
  if (!(threshold > 0)) throw new Error("--threshold takes a share, such as 0.1 for 10%.");
  const date = valueOf("--date");
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("--date takes YYYY-MM-DD.");
  return {
    members: args.includes("--members"),
    force: args.includes("--force"),
    fromCache: args.includes("--from-cache"),
    only: only && only.length ? only : null,
    skip,
    date,
    threshold,
    summaryAt: valueOf("--summary"),
    markdownAt: valueOf("--markdown"),
  };
}

/** What a step reached beyond the saved files. */
type Network = "none" | "SEC" | "SEC and Wikipedia" | "Yahoo Finance";

export interface StepResult {
  step: StepName;
  status: "ok" | "skipped" | "failed";
  seconds: number;
  network: Network;
  /** For a step that may talk to the SEC: the responses it fetched (new files in the EDGAR cache); 0 is all from cache. */
  secResponsesFetched?: number;
  detail?: string;
}

export interface RefreshSummary {
  started: string;
  options: { members: boolean; force: boolean; fromCache: boolean; only: string[] | null; skip: string[]; date: string | null; threshold: number };
  steps: StepResult[];
  capture: { captured: { ticker: string; why: string }[]; failed: string[]; splits: string[]; checkFailed: string[] } | null;
  textFigures: { checked: number; stale: StaleTextFigure[]; newlyStale: StaleTextFigure[] } | null;
  peers: { proposed: string[]; reproposed: string[]; needsReview: string[] } | null;
  prices: { date: string | null; atDate: number; total: number; otherDates: string[] } | null;
  betas: { changed: number; largest: string[] } | null;
  gatesAfterCapture: Moves["gates"];
  moves: Moves | null;
  restoredStampOnly: string[];
  filesChanged: string[];
  ok: boolean;
}

/** This legacy coordinator is diagnostic only. Every requested step must succeed. */
export const CRITICAL = new Set<StepName>(STEPS);

function edgarCacheDir(): string {
  return process.env.EDGAR_CACHE_DIR ?? join(tmpdir(), "deepvalue-edgar-cache");
}

/** Files in the EDGAR cache written at or after a moment: the SEC responses fetched since (a cached read writes none). */
async function cacheWritesSince(since: number): Promise<number> {
  try {
    const dir = edgarCacheDir();
    let count = 0;
    for (const name of await readdir(dir)) {
      if (!name.endsWith(".json")) continue;
      if ((await stat(join(dir, name))).mtimeMs >= since) count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

/** Runs one script, its output shown as it goes. Only the steps that reach the SEC are given the contact address. */
function runScript(script: string, args: string[], { reactServer = false, sec = false } = {}): number {
  const env = { ...process.env };
  if (!sec) delete env.SEC_CONTACT_EMAIL;
  const result = spawnSync(TSX, [...(reactServer ? ["--conditions=react-server"] : []), join(ROOT, "scripts", "universe", script), ...args], { cwd: ROOT, env, stdio: "inherit" });
  return result.status ?? 1;
}

// Skipping filing capture still requires repricing the industrial comparisons
// from the staged peers. The offline operation verifies the saved filing
// basis before writing and never receives SEC credentials.
export function rebuildMultiples(skipCapture: boolean, run: typeof runScript = runScript) {
  const code = run("peer-multiples.ts", [], { reactServer: true });
  if (code !== 0 || !skipCapture) return { code };
  const derived = run("lens-figures.ts", ["--multiples-only"], { reactServer: true });
  return { code: derived, detail: derived === 0 ? "Repriced saved lens comparisons" : "Saved lens repricing failed" };
}

const readJson = async <T>(path: string): Promise<T | null> => {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
};

/** Every text figure read by hand, from every file in src/data/sector/text. */
async function allTextFigures(): Promise<TextFigure[]> {
  const out: TextFigure[] = [];
  for (const file of (await readdir(TEXT_DIR)).filter((name) => name.endsWith(".json")).sort()) out.push(...textFiguresIn(file, await readJson(join(TEXT_DIR, file))));
  return out;
}

async function snapshotsOf(tickers: Iterable<string>): Promise<Map<string, CompanyFinancials>> {
  const out = new Map<string, CompanyFinancials>();
  for (const ticker of new Set(tickers)) {
    const snapshot = await readJson<CompanySnapshot>(`${DEMO_DIR}${ticker}.json`);
    if (snapshot) out.set(ticker, snapshot.financials);
  }
  return out;
}

const git = (args: string[]): { ok: boolean; out: string } => {
  const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { ok: result.status === 0, out: result.stdout ?? "" };
};

/** The data files the run changed, as git sees them (new files too). An unknown diff cannot prove a no-op. */
function changedFiles(): string[] {
  const status = git(["status", "--porcelain", "--untracked-files=all", "--", ...DATA_PATHS]);
  if (!status.ok) throw Error("Git status unavailable; cannot verify changes");
  return status.out
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
}

/** Puts back every changed JSON file whose only change is a run's stamp, so a week with no news opens no pull request. */
async function restoreStampOnly(): Promise<string[]> {
  const restored: string[] = [];
  for (const path of changedFiles()) {
    if (!path.endsWith(".json")) continue;
    const before = git(["show", `HEAD:${path}`]);
    if (!before.ok) continue;
    const full = join(ROOT, path);
    if (sameButStamps(before.out, await readFile(full, "utf8"))) {
      await writeFile(full, before.out);
      restored.push(path);
    }
  }
  return restored;
}

const pct = (x: number | null): string => (x === null ? "n/a" : `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
const money = (x: number | null): string => (x === null ? "none" : x.toFixed(2));

/**
 * Text from outside the summary's own wording (a step's error message, a failed company's reason, a figure's label)
 * made safe to put in a Markdown table cell or list item: whitespace and line breaks become single spaces, so it
 * stays on its line; "|" cannot end a cell; and "<" cannot open a tag (a stray "</details>" would close the pull
 * request's own details block). The summary is a pull request's body, which a person reads and trusts.
 */
export const md = (text: unknown): string =>
  String(text)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/</g, "&lt;");

/** The summary in words, for the log and a pull request's body. */
export function summaryMarkdown(summary: RefreshSummary): string {
  const lines: string[] = [];
  const o = summary.options;
  lines.push(`## Data refresh ${md(summary.started.slice(0, 10))}`, "");
  lines.push(`${summary.ok ? "Finished" : "Stopped"}${o.only ? ` on ${md(o.only.join(" "))}` : " on every company"}${o.fromCache ? ", SEC responses from the cache" : ""}${o.skip.length ? `, without ${md(o.skip.join(", "))}` : ""}.`, "");
  lines.push("| Step | Status | Seconds | Reached |", "|---|---|---|---|");
  for (const s of summary.steps) {
    const reached = s.network === "none" ? "saved files only" : s.secResponsesFetched !== undefined ? `${s.network} (${s.secResponsesFetched} responses fetched)` : s.network;
    lines.push(`| ${md(s.step)} | ${s.status}${s.detail ? `: ${md(s.detail)}` : ""} | ${s.seconds} | ${s.status === "skipped" ? "" : md(reached)} |`);
  }
  const c = summary.capture;
  if (c) {
    lines.push("", `**Captured ${c.captured.length}**${c.failed.length ? `, ${c.failed.length} failed` : ""}${c.checkFailed.length ? `, ${c.checkFailed.length} could not be checked` : ""}.`);
    for (const x of c.captured) lines.push(`- ${md(x.ticker)}: ${md(x.why)}`);
    for (const x of c.failed) lines.push(`- failed: ${md(x)}`);
    for (const x of c.splits) lines.push(`- split kept: ${md(x)}`);
  }
  const t = summary.textFigures;
  if (t) {
    lines.push("", `**Text figures read by hand:** ${t.stale.length} of ${t.checked} stale because a newer filing exists (${t.newlyStale.length} made stale by this run).${t.stale.length ? " Re-read these from the new filing:" : ""}`);
    for (const x of t.stale) lines.push(`- ${md(x.ticker)} ${md(x.figure)} (${md(x.file)}): read for ${md(x.period)} (${md(x.accession)}); the company has filed for ${md(x.latest)}${t.newlyStale.includes(x) ? " (new this run)" : ""}`);
  }
  if (summary.gatesAfterCapture.length) {
    lines.push("", "**Data gates after the capture:**");
    for (const g of summary.gatesAfterCapture) lines.push(`- ${md(g.ticker)}: ${g.newlyFailing.length ? `now fails ${md(g.newlyFailing.join(", "))}` : ""}${g.newlyFailing.length && g.nowPassing.length ? "; " : ""}${g.nowPassing.length ? `now passes ${md(g.nowPassing.join(", "))}` : ""}`);
  }
  const p = summary.peers;
  if (p) {
    lines.push("", `**Peers:** ${p.proposed.length} proposed where there was none${p.proposed.length ? ` (${md(p.proposed.join(" "))})` : ""}; ${p.reproposed.length} of the rule's own changed; ${p.needsReview.length} reviewed sets to look at again (left as they are).`);
    for (const x of [...p.reproposed, ...p.needsReview]) lines.push(`- ${md(x)}`);
  }
  const pr = summary.prices;
  if (pr) lines.push("", `**Prices:** ${pr.atDate} of ${pr.total} at the close of ${md(pr.date ?? "no date")}${pr.otherDates.length ? `; on another date (no price that day): ${md(pr.otherDates.join(", "))}` : ""}.`);
  const b = summary.betas;
  if (b) lines.push("", `**Betas:** ${b.changed} changed${b.largest.length ? `; largest moves ${md(b.largest.join(", "))}` : ""}.`);
  const m = summary.moves;
  if (m) {
    lines.push("", `**States:** ${m.states.length} changed.`);
    for (const x of m.states) lines.push(`- ${md(x.ticker)}: ${md(x.from)} → ${md(x.to)}`);
    lines.push("", `**Valuation review** (moves over ${(o.threshold * 100).toFixed(0)}%, method changes or availability changes) · ${m.values.length}`);
    for (const x of m.values) {
      const evidence: string[] = [];
      if (x.previousMethod !== undefined) evidence.push(`method changed from ${md(x.previousMethod)}`);
      if (x.from === null) evidence.push("value newly available");
      if (x.to === null) evidence.push("value no longer available");
      if (x.from === 0 && x.to !== null && x.to !== 0) evidence.push("zero baseline");
      if (x.from !== null && x.to !== null && x.from * x.to < 0) evidence.push("sign reversal");
      const failed = m.gates.find(g => g.ticker === x.ticker)?.newlyFailing;
      if (failed?.length) evidence.push(`newly failed checks · ${md(failed.join(", "))}`);
      const stale = t?.newlyStale.filter(f => f.ticker === x.ticker);
      if (stale?.length) evidence.push("newly stale source figures");
      const snapshot = c?.captured.find(item => item.ticker === x.ticker);
      if (snapshot) evidence.push(`snapshot refreshed · ${md(snapshot.why)}`);
      if (!evidence.length) evidence.push("unexplained move · review inputs and assumptions");
      lines.push(`- ${md(x.ticker)} (${md(x.method)}): ${money(x.from)} → ${money(x.to)} (${pct(x.change)}) — ${evidence.join(" / ")}`);
    }
    if (m.added.length) lines.push("", `**Added:** ${md(m.added.join(" "))}`);
    if (m.removed.length) lines.push("", `**No longer checked:** ${md(m.removed.join(" "))}`);
  }
  if (summary.restoredStampOnly.length) lines.push("", `Put back (only a run's stamp changed): ${summary.restoredStampOnly.length} files.`);
  lines.push("", summary.filesChanged.length ? `**Files changed: ${summary.filesChanged.length}.**` : "**No change to the saved data.**");
  for (const f of summary.filesChanged.slice(0, 60)) lines.push(`- ${md(f)}`);
  if (summary.filesChanged.length > 60) lines.push(`- … and ${summary.filesChanged.length - 60} more`);
  return `${lines.join("\n")}\n`;
}

export async function legacyRefresh(args:string[]): Promise<void> {
  const options = parseOptions(args);
  // Never modify the checkout or call an upstream provider only to learn
  // halfway through the diagnostic that another required feed is ineligible.
  if (options.members && !options.only && !options.skip.has("members")) requirePublicMarketFeed("Index membership");
  if (!options.skip.has("prices") || !options.skip.has("betas")) requirePublicMarketFeed("Yahoo Finance");
  if (changedFiles().length) throw Error("Use a clean isolated checkout for refresh");
  const work = await mkdtemp(join(tmpdir(), "deepvalue-refresh-"));
  const summary: RefreshSummary = {
    started: new Date().toISOString(),
    options: { members: options.members, force: options.force, fromCache: options.fromCache, only: options.only, skip: [...options.skip], date: options.date, threshold: options.threshold },
    steps: [],
    capture: null,
    textFigures: null,
    peers: null,
    prices: null,
    betas: null,
    gatesAfterCapture: [],
    moves: null,
    restoredStampOnly: [],
    filesChanged: [],
    ok: true,
  };
  const only = options.only ?? [];

  // Where the run starts from: each company's saved state and the value its saved data gives, and the stale text figures.
  console.log("\n== baseline: the saved data as it stands");
  if (runScript("report.ts", ["--no-write", "--values", join(work, "before.json")], { reactServer: true }) !== 0) throw new Error("The report could not be run on the saved data; nothing was changed.");
  const before = await readJson<Record<string, CompanyValue>>(join(work, "before.json"));
  if (!before || !Object.keys(before).length) throw Error("Missing baseline report");
  const figures = await allTextFigures();
  const staleBefore = unresolvedStale(figures, await snapshotsOf(figures.map((f) => f.ticker)));
  const betasBefore = await readJson<{ betas: Record<string, { unlevered: number; monthly?: { unlevered: number } }> }>(BETAS);

  const step = async (name: StepName, network: Network, body: () => Promise<{ code: number; detail?: string }>, skipBecause?: string): Promise<boolean> => {
    if (options.skip.has(name) || skipBecause) {
      summary.steps.push({ step: name, status: "skipped", seconds: 0, network, detail: skipBecause ?? "left out (--skip)" });
      return true;
    }
    console.log(`\n== ${name}`);
    const started = Date.now();
    let code = 1;
    let detail: string | undefined;
    try {
      ({ code, detail } = await body());
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    const result: StepResult = { step: name, status: code === 0 ? "ok" : "failed", seconds: Math.round((Date.now() - started) / 100) / 10, network, ...(detail ? { detail } : {}) };
    if (network.startsWith("SEC")) result.secResponsesFetched = await cacheWritesSince(started);
    summary.steps.push(result);
    if (code !== 0 && CRITICAL.has(name)) summary.ok = false;
    return code === 0 || !CRITICAL.has(name);
  };

  const steps: (() => Promise<boolean>)[] = [
    () => step("members", "SEC and Wikipedia", async () => ({ code: runScript("members.ts", options.date ? ["--date",options.date] : [], { sec: true }) }), !options.members ? "not asked for (--members)" : options.only ? "not with --only: it rewrites the whole list" : undefined),
    () =>
      step("capture", "SEC", async () => {
        const record = join(work, "capture.json");
        const code = runScript("capture.ts", ["--new-filings", ...(options.date ? ["--date",options.date] : []), ...(options.force ? ["--force"] : []), ...(options.fromCache ? ["--from-cache"] : []), "--record", record, ...only], { sec: true });
        summary.capture = await readJson(record);
        if (!summary.capture || summary.capture.failed.length || summary.capture.checkFailed.length)
          return { code: 1, detail: "Incomplete SEC capture" };
        return { code };
      }),
    () =>
      step("text", "none", async () => {
        const stale = unresolvedStale(figures, await snapshotsOf(figures.map((f) => f.ticker)));
        const was = new Set(staleBefore.map((f) => `${f.file}|${f.ticker}|${f.figure}|${f.period}`));
        summary.textFigures = { checked: figures.length, stale, newlyStale: stale.filter((f) => !was.has(`${f.file}|${f.ticker}|${f.figure}|${f.period}`)) };
        return { code: stale.length || !figures.length ? 1 : 0, detail: `${stale.length} of ${figures.length} stale` };
      }),
    () =>
      step("gates", "none", async () => {
        const code = runScript("report.ts", ["--values", join(work, "gates.json")], { reactServer: true });
        if (code !== 0) return { code };
        const gates = (await readJson<Record<string, CompanyValue>>(join(work, "gates.json"))) ?? {};
        summary.gatesAfterCapture = movesBetween(before, gates, Infinity).gates;
        const newly = summary.gatesAfterCapture.filter((g) => g.newlyFailing.length).length;
        if (!Object.keys(gates).length) throw Error("Missing gate report");
        const limit = 0;
        if (newly > limit) return { code: 1, detail: `${newly} companies newly fail a data gate (more than ${limit}): the capture is taken to have broken the mapping` };
        return { code: 0, detail: `${newly} newly fail a data gate` };
      }),
    () =>
      step("peers", "none", async () => {
        const record = join(work, "peers.json");
        const code = runScript("peers.ts", ["--propose", "--record", record]);
        summary.peers = await readJson(record);
        if (!summary.peers || summary.peers.needsReview.length) return {code:1,detail:"Missing peer verification"};
        return { code };
      }),
    () =>
      step("prices", "Yahoo Finance", async () => {
        const code = runScript("prices.ts", [...(options.date ? ["--date", options.date] : []), ...(only.length ? ["--only", ...only] : [])]);
        return { code, ...(code ? { detail: "no price was written (the saved prices are on one date); the refresh stops here" } : {}) };
      }),
    () =>
      step("betas", "Yahoo Finance", async () => {
        const code = runScript("betas.ts", only.length ? ["--only", ...only] : []);
        return { code, ...(code ? { detail: "saved betas kept" } : {}) };
      }),
    () => step("multiples", "none", async () => rebuildMultiples(options.skip.has("lens"))),
    () =>
      step("lens", "SEC", async () => {
        const code = runScript("lens-figures.ts", [], { sec: true, reactServer: true });
        return { code, ...(code ? { detail: "saved lens figures kept" } : {}) };
      }),
    () =>
      step("report", "none", async () => {
        validateDisclosures();
        const code = runScript("report.ts", ["--values", join(work, "after.json")], { reactServer: true });
        const after = await readJson<Record<string, CompanyValue>>(join(work, "after.json"));
        if (!after || !Object.keys(after).length) throw Error("Missing final report");
        summary.moves = movesBetween(before, after, options.threshold);
        if (summary.moves.gates.some(g => g.newlyFailing.length) || summary.moves.removed.length)
          return {code:1,detail:"Newly failing gates or lost coverage"};
        return { code };
      }),
    () => step("share", "none", async () => ({ code: runScript("share-figures.ts", [], { reactServer: true }) })),
    () => step("memos", "none", async () => ({ code: runScript("../briefs.ts", ["--write"], { reactServer: true }) })),
  ];
  for (const run of steps) if (!(await run())) break;

  // Prices: how many sit on the one date.
  const manifest = await readManifest();
  const open = manifest.entries.filter((e) => e.state !== "not-covered" && (e.capturedAt || e.featured)).map((e) => e.ticker);
  const dates = new Map<string, string>();
  for (const ticker of open) {
    const snapshot = await readJson<CompanySnapshot>(`${DEMO_DIR}${ticker}.json`);
    dates.set(ticker, snapshot?.quote?.asOf ?? "none");
  }
  const outside = await readJson<import("../../src/data/providers/demo").SavedPeers>(join(DEMO_DIR, "peers.json"));
  if (!outside) throw Error("Missing outside peers");
  for (const [ticker, peer] of Object.entries(outside.peers)) {
    if (dates.has(ticker)) throw Error("Overlapping peer " + ticker);
    dates.set(ticker, peer.quote?.asOf ?? "none");
  }
  const counts = new Map<string, number>();
  for (const date of dates.values()) counts.set(date, (counts.get(date) ?? 0) + 1);
  const common = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  summary.prices = { date: common, atDate: counts.get(common ?? "") ?? 0, total: dates.size, otherDates: [...dates].filter(([, d]) => d !== common).map(([t, d]) => `${t} ${d}`) };

  // Betas: how many moved, and the largest moves in the blended unlevered beta.
  const betasAfter = await readJson<typeof betasBefore>(BETAS);
  if (betasBefore && betasAfter) {
    const blend = (b?: { unlevered: number; monthly?: { unlevered: number } }): number | null => (b ? (b.monthly ? (b.unlevered + b.monthly.unlevered) / 2 : b.unlevered) : null);
    const moved = Object.keys(betasAfter.betas)
      .map((t) => ({ t, from: blend(betasBefore.betas[t]), to: blend(betasAfter.betas[t]) }))
      .filter((x) => x.from !== x.to);
    summary.betas = {
      changed: moved.length,
      largest: moved
        .filter((x) => x.from !== null && x.to !== null)
        .sort((a, b) => Math.abs(b.to! - b.from!) - Math.abs(a.to! - a.from!))
        .slice(0, 10)
        .map((x) => `${x.t} ${x.from!.toFixed(2)} → ${x.to!.toFixed(2)}`),
    };
  }

  if (!common || common === "none" || counts.size !== 1 || (options.date && options.date !== common) ||
      !summary.betas || summary.steps.some(s => s.status === "failed")) summary.ok = false;
  summary.restoredStampOnly = await restoreStampOnly();
  summary.filesChanged = changedFiles();
  const markdown = summaryMarkdown(summary);
  console.log(`\n${markdown}`);
  if (options.summaryAt) await writeFile(options.summaryAt, `${JSON.stringify(summary, null, 1)}\n`);
  if (options.markdownAt) await writeFile(options.markdownAt, markdown);
  if (!summary.ok) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  legacyRefresh(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
