/**
 * Proposes a starting peer set for every company in the universe with a model.
 *
 *   npm run universe:peers                 propose and write src/data/universe/peers.json
 *   npm run universe:peers -- --review DIR also write one file per GICS sector into DIR, for review
 *   npm run universe:peers -- --apply FILE merge reviewed sets (JSON list of {ticker, peers, group, note}) and write;
 *                                          a reviewed set is kept as reviewed, up to eight peers (a proposal has six)
 *   npm run universe:peers -- --propose    the weekly refresh: propose sets only where there is none or the set is the
 *                                          rule's own; a reviewed set is never changed, and one naming a company with no
 *                                          saved figures is listed for review instead. --record FILE writes the lists.
 *
 * The rule: companies in the same GICS sub-industry, closest in revenue first;
 * where those are fewer than five, the nearest SIC codes within the same GICS
 * sector fill the set. Only companies with saved figures are proposed. The 25
 * featured companies keep their hand-picked sets (src/workspace/peers.ts).
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import { companyKind, type CompanyKind } from "../../src/data/kinds";
import { STARTING_PEERS } from "../../src/workspace/peers";
import { DEMO_DIR, readManifest, type ManifestEntry } from "./manifest";

export const PEERS_PATH = fileURLToPath(new URL("../../src/data/universe/peers.json", import.meta.url));

export interface PeerSet {
  group: string;
  tickers: string[];
  /** rule: proposed by the rule above; reviewed: checked or corrected by a reviewer. */
  basis: "rule" | "reviewed";
  note?: string;
}

/** A proposed set's size. */
const TARGET = 6;
const MINIMUM = 4;
/** A reviewed set is kept as the reviewer gave it, up to the 5 to 8 peers the review brief allows. */
export const REVIEWED_MAX = 8;

/** A reviewer's set, as `--apply` reads it. */
export interface ReviewedSet {
  ticker: string;
  peers: string[];
  group?: string;
  note?: string;
}

/**
 * Merges reviewed sets into the peer sets, each as reviewed (in its order, up to REVIEWED_MAX), keeping only peers
 * with saved figures: a saved company (`subIndustryOf`) or a saved outside peer (`outsidePeers`, the tickers in
 * src/data/demo/peers.json). Tickers are upper-cased and each peer counts once. A set left with fewer than MINIMUM usable peers is not applied. Returns the tickers left out.
 */
export function applyReviewed(
  sets: Record<string, PeerSet>,
  reviewed: ReviewedSet[],
  subIndustryOf: Map<string, string>,
  outsidePeers: ReadonlySet<string> = new Set(),
): string[] {
  const leftOut: string[] = [];
  for (const r of reviewed) {
    const subject = r.ticker.toUpperCase();
    // Each peer once, in the reviewer's order: a repeated ticker is one peer, not several.
    const valid = [...new Set(r.peers.map((t) => t.toUpperCase()))].filter((t) => (subIndustryOf.has(t) || outsidePeers.has(t)) && t !== subject);
    if (valid.length < MINIMUM || !subIndustryOf.has(subject)) {
      leftOut.push(`${subject} (${valid.length} usable peers)`);
      continue;
    }
    sets[subject] = { group: r.group ?? sets[subject]?.group ?? subIndustryOf.get(subject)!, tickers: valid.slice(0, REVIEWED_MAX), basis: "reviewed", ...(r.note ? { note: r.note } : {}) };
  }
  return leftOut;
}

export interface Candidate {
  ticker: string;
  name: string;
  sector: string;
  subIndustry: string;
  sic: number;
  /** Peers are proposed within a kind: a bank's among banks, a REIT's among REITs. */
  kind: CompanyKind;
  /** Revenue, or for a kind that reports none (a bank), total assets: the size peers are matched on. */
  revenue: number;
}

async function candidates(entries: ManifestEntry[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const entry of entries) {
    if (entry.state === "not-covered" || !entry.capturedAt && !entry.featured) continue;
    try {
      const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${entry.ticker}.json`, "utf8")) as CompanySnapshot;
      const income = snapshot.financials.ltm.incomeStatement ?? snapshot.financials.annual.incomeStatements.at(-1);
      const kind = companyKind(entry);
      const assets = (snapshot.financials.ltm.balanceSheet ?? snapshot.financials.annual.balanceSheets.at(-1))?.totalAssets?.value ?? 0;
      const revenue = kind === "operating" ? (income?.revenue?.value ?? 0) : assets;
      if (!(revenue > 0)) continue;
      out.push({ ticker: entry.ticker, name: entry.name, sector: entry.gicsSector ?? "", subIndustry: entry.group ?? "", sic: Number(entry.sic ?? 0), kind, revenue });
    } catch {
      // No snapshot.
    }
  }
  return out;
}

/** Distance in size: how many times larger one revenue is than the other, on a log scale. */
const sizeGap = (a: number, b: number): number => Math.abs(Math.log(a / b));

export function proposeSet(subject: Candidate, all: Candidate[]): PeerSet {
  const others = all.filter((c) => c.ticker !== subject.ticker && c.kind === subject.kind);
  const same = others.filter((c) => c.subIndustry === subject.subIndustry).sort((a, b) => sizeGap(a.revenue, subject.revenue) - sizeGap(b.revenue, subject.revenue));
  let tickers = same.slice(0, TARGET).map((c) => c.ticker);
  let note: string | undefined;
  if (tickers.length < 5) {
    const sicDistance = (c: Candidate): number => {
      const a = String(c.sic).padStart(4, "0");
      const b = String(subject.sic).padStart(4, "0");
      return a.slice(0, 3) === b.slice(0, 3) ? 0 : a.slice(0, 2) === b.slice(0, 2) ? 1 : 2;
    };
    const fill = others
      .filter((c) => c.sector === subject.sector && !tickers.includes(c.ticker) && c.subIndustry !== subject.subIndustry)
      .sort((a, b) => sicDistance(a) - sicDistance(b) || sizeGap(a.revenue, subject.revenue) - sizeGap(b.revenue, subject.revenue));
    const added = fill.slice(0, 5 - tickers.length);
    if (added.length) note = `Fewer than five in ${subject.subIndustry}; filled from the ${subject.sector} sector by nearest industry code and size.`;
    tickers = [...tickers, ...added.map((c) => c.ticker)];
  }
  return { group: subject.subIndustry || subject.sector, tickers, basis: "rule", ...(note ? { note } : {}) };
}

export interface Proposals {
  sets: Record<string, PeerSet>;
  /** Companies with no set before, now given the rule's. */
  proposed: string[];
  /** Companies whose set was the rule's and is proposed afresh with other peers. */
  reproposed: string[];
  /** Reviewed sets left as they are that a person should look at again, and why. */
  needsReview: string[];
}

/**
 * The refresh's peer step: proposals only. A company with no set, or with the rule's own set, gets the rule's
 * proposal; a reviewed set and a featured company's hand-picked one are never changed, and a reviewed set naming a
 * company with no saved figures (one that left the index, or is not captured) is listed for review. Sets of
 * companies no longer listed are kept as they are.
 */
export function proposeOnly(sets: Record<string, PeerSet>, all: Candidate[], handPicked: ReadonlySet<string>, outsidePeers: ReadonlySet<string> = new Set()): Proposals {
  const out: Proposals = { sets: { ...sets }, proposed: [], reproposed: [], needsReview: [] };
  // A saved outside peer (src/data/demo/peers.json) has saved figures too: a reviewed set may name it.
  const saved = new Set([...all.map((c) => c.ticker), ...outsidePeers]);
  for (const subject of all) {
    if (handPicked.has(subject.ticker)) continue;
    const existing = sets[subject.ticker];
    if (existing?.basis === "reviewed") {
      const missing = existing.tickers.filter((t) => !saved.has(t));
      if (missing.length) out.needsReview.push(`${subject.ticker}: ${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} no saved figures`);
      continue;
    }
    const proposal = proposeSet(subject, all);
    if (!existing) out.proposed.push(subject.ticker);
    else if (proposal.tickers.join() !== existing.tickers.join()) out.reproposed.push(`${subject.ticker}: ${existing.tickers.join(" ")} → ${proposal.tickers.join(" ")}`);
    out.sets[subject.ticker] = proposal;
  }
  // The saved order kept, new companies after it, so the file's diff shows only what changed.
  const added = Object.keys(out.sets).filter((t) => !(t in sets)).sort((a, b) => a.localeCompare(b));
  out.sets = Object.fromEntries([...Object.keys(sets), ...added].map((t) => [t, out.sets[t]!]));
  return out;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const reviewDir = args.includes("--review") ? args[args.indexOf("--review") + 1] : null;
  const applyFile = args.includes("--apply") ? args[args.indexOf("--apply") + 1] : null;
  const manifest = await readManifest();
  const all = await candidates(manifest.entries);
  const byTicker = new Map(all.map((c) => [c.ticker, c]));

  // Saved outside peers (src/data/demo/peers.json): companies outside the index whose figures are saved, which a set may name.
  const outside = new Set<string>(Object.keys((JSON.parse(await readFile(`${DEMO_DIR}peers.json`, "utf8").catch(() => '{"peers":{}}')) as SavedPeers).peers));
  const known = (ticker: string): boolean => byTicker.has(ticker) || outside.has(ticker);

  let sets: Record<string, PeerSet> = {};
  // The file's own indentation, kept on a write so the diff shows only what changed.
  const indent = /^\{\n( +)"/.exec(await readFile(PEERS_PATH, "utf8").catch(() => ""))?.[1]?.length ?? 1;
  try {
    sets = JSON.parse(await readFile(PEERS_PATH, "utf8")) as Record<string, PeerSet>;
  } catch {
    sets = {};
  }
  const savedTickers = Object.keys(sets);

  if (args.includes("--propose")) {
    const recordAt = args.includes("--record") ? args[args.indexOf("--record") + 1] : null;
    const result = proposeOnly(sets, all, new Set(Object.keys(STARTING_PEERS)), outside);
    // Written only when a set changed, in the file's own indentation.
    if (result.proposed.length || result.reproposed.length) {
      await writeFile(PEERS_PATH, `${JSON.stringify(result.sets, null, indent)}\n`);
    }
    console.log(`${Object.keys(result.sets).length} peer sets; ${result.proposed.length} proposed where there was none, ${result.reproposed.length} of the rule's own changed, ${result.needsReview.length} reviewed sets to look at again`);
    for (const line of [...result.reproposed, ...result.needsReview]) console.log(`  ${line}`);
    if (recordAt) await writeFile(recordAt, `${JSON.stringify({ proposed: result.proposed, reproposed: result.reproposed, needsReview: result.needsReview }, null, 1)}\n`);
    return;
  }

  if (applyFile) {
    const reviewed = JSON.parse(await readFile(applyFile, "utf8")) as ReviewedSet[];
    const leftOut = applyReviewed(sets, reviewed, new Map(all.map((c) => [c.ticker, c.subIndustry])), outside);
    for (const entry of leftOut) console.log(`  reviewed set left out: ${entry}`);
    console.log(`${reviewed.length - leftOut.length} reviewed sets applied`);
  } else {
    for (const subject of all) {
      if (STARTING_PEERS[subject.ticker]) continue;
      if (sets[subject.ticker]?.basis === "reviewed") continue;
      sets[subject.ticker] = proposeSet(subject, all);
    }
  }

  // A peer that has no model (not covered, or not captured) is dropped; a set left short is topped up by the rule.
  for (const [ticker, set] of Object.entries(sets)) {
    const subject = byTicker.get(ticker);
    if (!subject) continue;
    const kept = set.tickers.filter((t) => known(t) && t !== ticker);
    if (kept.length < Math.min(5, set.tickers.length)) {
      // Fill first from the reviewed sets of its own peers (they stay in the same business), most named first,
      // then by the rule.
      const votes = new Map<string, number>();
      for (const peer of kept) {
        for (const candidate of sets[peer]?.tickers ?? []) {
          if (candidate !== ticker && !kept.includes(candidate) && byTicker.has(candidate)) votes.set(candidate, (votes.get(candidate) ?? 0) + 1);
        }
      }
      const fromPeers = [...votes].sort((a, b) => b[1] - a[1] || sizeGap(byTicker.get(a[0])!.revenue, subject.revenue) - sizeGap(byTicker.get(b[0])!.revenue, subject.revenue)).map(([t]) => t);
      const fill = [...fromPeers, ...proposeSet(subject, all).tickers.filter((t) => !kept.includes(t) && !fromPeers.includes(t))];
      set.tickers = [...kept, ...fill].slice(0, Math.max(5, Math.min(TARGET, set.tickers.length)));
    } else {
      set.tickers = kept;
    }
  }
  // The saved order kept, sets with none before after it by ticker, so the file's diff shows only what changed.
  const savedOrder = new Map(savedTickers.map((t, i) => [t, i]));
  const rank = (t: string): number => savedOrder.get(t) ?? Number.MAX_SAFE_INTEGER;
  const sorted = Object.fromEntries(
    Object.entries(sets)
      .filter(([t]) => byTicker.has(t))
      .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b)),
  );
  await writeFile(PEERS_PATH, `${JSON.stringify(sorted, null, indent)}\n`);
  const short = Object.entries(sorted).filter(([, s]) => s.tickers.length < MINIMUM);
  console.log(`${Object.keys(sorted).length} peer sets; ${short.length} with fewer than ${MINIMUM}: ${short.map(([t]) => t).join(", ")}`);

  if (reviewDir) {
    await mkdir(reviewDir, { recursive: true });
    const bySector = new Map<string, unknown[]>();
    for (const [ticker, set] of Object.entries(sorted)) {
      const c = byTicker.get(ticker)!;
      const row = {
        ticker,
        name: c.name,
        subIndustry: c.subIndustry,
        sic: c.sic,
        revenueBn: Math.round(c.revenue / 1e8) / 10,
        proposed: set.tickers.map((t) => ({ ticker: t, name: byTicker.get(t)?.name, subIndustry: byTicker.get(t)?.subIndustry, revenueBn: Math.round((byTicker.get(t)?.revenue ?? 0) / 1e8) / 10 })),
        note: set.note,
      };
      bySector.set(c.sector, [...(bySector.get(c.sector) ?? []), row]);
    }
    const universe = all.map((c) => ({ ticker: c.ticker, name: c.name, sector: c.sector, subIndustry: c.subIndustry, revenueBn: Math.round(c.revenue / 1e8) / 10 }));
    await writeFile(join(reviewDir, "universe.json"), JSON.stringify(universe));
    for (const [sector, rows] of bySector) await writeFile(join(reviewDir, `${sector.replace(/\W+/g, "-").toLowerCase()}.json`), JSON.stringify(rows, null, 1));
    console.log(`review files for ${bySector.size} sectors in ${reviewDir}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
