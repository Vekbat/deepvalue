// =============================================================================
// MEMO LANE: THE PROBE'S SAVED REQUESTS, MADE AND CHECKED FREE
// Writes the file a probe runs from (probe.ts): each company's evidence, its exact first request, the exact review of
// each test fault, and digests over all of it. No key, no network, no API call.
//
//   npm run memos:probe -- save TXN LLY ... --faults <faults.json> [--out <file>]
//       at most 14 companies, from one data release. A company that cannot be drafted is skipped and named in the file.
//       faults.json is a list of 3 obvious and 5 subtle faults, each { id, kind, about, rules, ticker, draft, wrong }:
//       a whole memo as the writer would answer it, and the wrong words exactly as it writes them. One for a company
//       that is not in the file also gives its `company` and `evidence`, as <T>.subject.json holds them (memos:slots).
//   npm run memos:probe -- check [--out <file>]
//       checks the file as the paid run will, and prints what the probe would cost.
// The exit code is 0 when the file can be run, 2 when it cannot, and 1 when the command could not run.
// Run on saved data: DATA_MODE=demo, after npm run prebuild.
// =============================================================================

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { laneConfig } from "./config";
import { buildProbeFile, costLines, FaultList, PROBE_FAULTS, PROBE_FILE, PROBE_MEMOS, probeConfig, probeFileProblem, type FaultInput, type ProbeFile, type ProbeRelease } from "./probe";
import type { SlotSubject } from "./slotPrompt";
import { subjectOf } from "./slotRequest";

const USAGE = "Usage: npm run memos:probe -- save <TICKER...> --faults <file> [--out <file>] | check [--out <file>]";
const REFUSED = 2;

/** The data release this checkout serves, once npm run prebuild has packaged it. */
const MARKET = ".generated/market.json";
export function liveRelease(file = MARKET): ProbeRelease {
  const market = JSON.parse(readFileSync(file, "utf8")) as { id?: unknown; date?: unknown };
  if (typeof market.id !== "string" || typeof market.date !== "string") throw new Error(`${file} names no data release: run npm run prebuild`);
  return { snapshot: market.id, close: market.date };
}

export async function probeCommand([mode, ...rest]: string[], market = MARKET): Promise<number> {
  const options = new Map<string, string>();
  const tickers: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i]!.startsWith("--")) options.set(rest[i]!, rest[++i] ?? "");
    else tickers.push(rest[i]!.toUpperCase());
  }
  const out = options.get("--out") || PROBE_FILE;
  // The lane's defaults: this command reads no repository variable and no key.
  const config = probeConfig(laneConfig({} as NodeJS.ProcessEnv));

  if (mode === "check" && !tickers.length) {
    if (!existsSync(out)) throw new Error(`There is no ${out}: run save first`);
    const file = JSON.parse(readFileSync(out, "utf8")) as ProbeFile;
    const problem = probeFileProblem(file, config);
    if (problem) { console.log(`Not usable: ${problem}.`); return REFUSED; }
    console.log(`Usable. Saved ${file.saved} from the ${file.release.close} release.`);
    if (file.skipped.length) console.log(`Skipped: ${file.skipped.map((s) => `${s.ticker} (${s.reason})`).join("; ")}.`);
    for (const line of costLines(file, config)) console.log(line);
    return 0;
  }
  if (mode !== "save" || !options.get("--faults") || !tickers.length || tickers.some((t) => !/^[A-Z][A-Z0-9.-]{0,9}$/.test(t))) throw new Error(USAGE);
  if (tickers.length > PROBE_MEMOS || new Set(tickers).size !== tickers.length) throw new Error(`Name at most ${PROBE_MEMOS} companies, each once`);
  const faults = FaultList.safeParse(JSON.parse(readFileSync(options.get("--faults")!, "utf8")));
  if (!faults.success) throw new Error(`${options.get("--faults")} is not a list of test faults in the form this command describes: ${faults.error.issues[0]?.path.join(".")} ${faults.error.issues[0]?.message}`);
  for (const kind of ["obvious", "subtle"] as const) {
    const n = faults.data.filter((f) => f.kind === kind).length;
    if (n !== PROBE_FAULTS[kind]) throw new Error(`The probe takes ${PROBE_FAULTS[kind]} ${kind} test faults, and the file has ${n}`);
  }

  const release = liveRelease(market);
  const subjects: SlotSubject[] = [], skipped: { ticker: string; reason: string }[] = [];
  for (const ticker of tickers) {
    try { subjects.push(await subjectOf(ticker)); } catch (error) {
      skipped.push({ ticker, reason: error instanceof Error ? error.message : String(error) });
      console.log(`${ticker}: skipped. ${skipped.at(-1)!.reason}`);
    }
  }
  if (!subjects.length) { console.log("No company could be drafted, so nothing was written."); return REFUSED; }
  const after = liveRelease(market);
  if (after.snapshot !== release.snapshot) throw new Error("The data release changed while the requests were being made: run save again");
  const file = buildProbeFile({ subjects, skipped, faults: faults.data as unknown as FaultInput[], release, saved: new Date().toISOString(), config });
  writeFileSync(out, JSON.stringify(file) + "\n");
  console.log(`Wrote ${out}: ${file.requests.map((r) => r.ticker).join(", ")}, from the ${release.close} release. Digest ${file.digest}.`);
  for (const line of costLines(file, config)) console.log(line);
  return 0;
}

if (/probeRequest\.ts$/.test(process.argv[1] ?? "")) {
  probeCommand(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
