import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync, writeFileSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { checkIdentity } from "./filings";
import { filingInterval } from "./diagnostics";
import { Activity, inspectActivity } from "./secActivity";
import { target } from "../../src/data/reference/exchangeCalendar";
import { MarketManifest } from "../../src/data/marketStatus";
import baseline from "./issuer-baseline.json";
import { bounded, Transient } from "./sources";

const endpoint = "https://www.sec.gov/files/company_tickers.json";
const maxBytes = 4 * 1024 * 1024;
const budget = 90_000;
const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const pinned = new Set(baseline.map(row => row.ticker));
const errors = {
  contact: "A valid SEC contact is required",
  temporary: "SEC ticker directory temporarily unavailable",
  invalid: "Invalid SEC ticker directory response",
  mismatch: "Missing, changed or ambiguous SEC issuers",
} as const;

// Only reviewed symbols and fixed messages can leave this process. A successful
// directory comparison says nothing about the availability of individual filings.
export const SecProbeReport = z.strictObject({
  schema: z.literal(1), success: z.boolean(), invalid: z.boolean(), retryable: z.boolean(),
  retrieved: z.iso.datetime(), digest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  expected: z.literal(baseline.length), matched: z.int().min(0).max(baseline.length),
  blockers: z.array(z.string().refine(t => pinned.has(t))).max(baseline.length),
  error: z.enum(errors).nullable(), activity: Activity.optional(),
}).refine(r => {
  if (r.activity && (!r.success || r.activity.sampled < r.retrieved)) return false;
  if (r.success !== (r.error === null) || r.retryable !== (r.error === errors.temporary) ||
      r.invalid !== (!r.success && !r.retryable)) return false;
  if (r.success || r.error === errors.mismatch)
    return r.digest !== null && r.matched + r.blockers.length === r.expected &&
      new Set(r.blockers).size === r.blockers.length && r.success === !r.blockers.length;
  return r.digest === null && r.matched === 0 && !r.blockers.length;
});
export type SecProbeReport = z.infer<typeof SecProbeReport>;

function assertTrusted() {
  const env = process.env;
  if (!env.CI && !env.GITHUB_ACTIONS && !env.GITHUB_REF && !env.GITHUB_REPOSITORY && !env.GITHUB_EVENT_NAME) {
    if ((env.MODE ?? "dry-run") === "dry-run") return;
    throw Error("Local SEC checks require dry-run mode");
  }
  if (env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === "Vekbat/deepvalue" &&
      env.GITHUB_REF === "refs/heads/main" &&
      ((env.GITHUB_EVENT_NAME === "schedule" && env.MODE === "weekly") ||
       (env.GITHUB_EVENT_NAME === "workflow_dispatch" && (env.MODE === "dry-run" || env.MODE === "weekly")))) {
    const git = (...args: string[]) => execFileSync("git", args, {
      cwd: root, encoding: "utf8", env: { PATH: env.PATH, NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (env.GITHUB_SHA === git("rev-parse", "HEAD") && !git("status", "--porcelain", "--untracked-files=all")) return;
  }
  throw Error("SEC check requires a trusted main checkout");
}

const row = z.strictObject({
  ticker: z.string().regex(/^[A-Za-z0-9.-]{1,32}$/),
  cik_str: z.int().positive().max(9999999999),
  title: z.string().trim().min(1).max(1024),
});
function compare(bytes: Uint8Array) {
  const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error(errors.invalid);
  const keys = Object.keys(data);
  if (!keys.length || keys.length > 50_000) throw Error(errors.invalid);
  const candidates = new Map<string, z.infer<typeof row>[]>();
  for (const key of keys) {
    if (!/^(0|[1-9]\d{0,5})$/.test(key)) throw Error(errors.invalid);
    const entry = row.parse(data[key]);
    const ticker = entry.ticker.toUpperCase().replaceAll(".", "-");
    if (!pinned.has(ticker)) continue;
    if (!candidates.has(ticker)) candidates.set(ticker, []);
    candidates.get(ticker)!.push(entry);
  }
  const blockers: string[] = [];
  for (const { ticker, cik_str } of baseline) {
    try {
      checkIdentity(ticker, String(cik_str).padStart(10, "0"), candidates.get(ticker) ?? []);
    } catch {
      blockers.push(ticker);
    }
  }
  return { blockers, digest: createHash("sha256").update(bytes).digest("hex") };
}

async function readJsonBytes(res: Response, url: string, limit: number) {
  const size = res.headers.get("content-length");
  if (res.redirected || (res.url && res.url !== url) || res.status !== 200 || !res.body ||
      res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      (size !== null && (!/^\d+$/.test(size) || Number(size) > limit))) {
    await res.body?.cancel().catch(() => {});
    throw Error(errors.invalid);
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new Transient(errors.temporary); });
    if (done) break;
    if (offset + value.length > limit) {
      await reader.cancel().catch(() => {});
      throw Error(errors.invalid);
    }
    parts.push(value);
    offset += value.length;
  }
  return Buffer.concat(parts);
}

let nextStart = 0;
function requestSec(url:string, limit:number, contact:string, get:typeof fetch, pause?:(ms:number)=>Promise<void>) {
  return bounded(async signal => {
    // Recheck after waking in case another caller started during the delay.
    while (Date.now() < nextStart) await sleep(nextStart - Date.now(), undefined, { signal });
    nextStart = Date.now() + 200;
    const res = await get(url, {
      headers: { "User-Agent": "deepvalue " + contact, Accept: "application/json" },
      signal, redirect: "manual", cache: "no-store",
    }).catch(() => { throw new Transient(errors.temporary); });
    if ([403, 408, 429].includes(res.status) || res.status >= 500) {
      await res.body?.cancel().catch(() => {});
      const after = res.headers.get("retry-after") ?? "0";
      const delay = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
      throw new Transient(errors.temporary, Number.isFinite(delay) ? delay : budget);
    }
    return readJsonBytes(res, url, limit);
  }, budget, pause);
}

// Fixed SEC host and validated numeric CIK only. The contact is never forwarded
// to another domain, to the build, or to the evaluator reading the report.
export async function probeActivity(previous:string, session:string, get = fetch) {
  assertTrusted();
  const parsed = z.email().max(254).safeParse(process.env.SEC_CONTACT_EMAIL);
  if (!parsed.success) throw Error(errors.contact);
  const contact = parsed.data;
  const load = (path: "submissions" | "api/xbrl/companyfacts") => (cik: string) => {
    if (!/^\d{10}$/.test(cik)) throw Error("Invalid issuer");
    const url = "https://data.sec.gov/" + path + "/CIK" + cik + ".json";
    return requestSec(url,32 * 1024 * 1024,contact,get);
  };
  return inspectActivity(previous, session, load("submissions"), load("api/xbrl/companyfacts"));
}

export async function probeSec(get = fetch, pause?: (ms: number) => Promise<void>): Promise<SecProbeReport> {
  assertTrusted();
  const report = (error: SecProbeReport["error"], digest: string | null = null, blockers: string[] = []) =>
    SecProbeReport.parse({
      schema: 1, success: !error, invalid: !!error && error !== errors.temporary,
      retryable: error === errors.temporary, retrieved: new Date().toISOString(), digest,
      expected: baseline.length, matched: digest ? baseline.length - blockers.length : 0, blockers, error,
    });
  const contact = z.email().max(254).safeParse(process.env.SEC_CONTACT_EMAIL);
  if (!contact.success) return report(errors.contact);
  try {
    const { digest, blockers } = compare(await requestSec(endpoint, maxBytes, contact.data, get, pause));
    return report(blockers.length ? errors.mismatch : null, digest, blockers);
  } catch (e) {
    return report(e instanceof Transient ? errors.temporary : errors.invalid);
  }
}

async function main() {
  const [flag, path, ...rest] = process.argv.slice(2);
  if (flag !== "--out" || !path?.endsWith(".json") || rest.length) throw Error("Invalid SEC probe arguments");
  const out = join(realpathSync(dirname(resolve(path))), basename(path));
  if (out.startsWith(root + sep) || lstatSync(out, { throwIfNoEntry: false })) throw Error("Invalid report path");
  const report = await probeSec();
  if (report.success && process.env.TARGET_FRIDAY) {
    const window = target(z.iso.date().parse(process.env.TARGET_FRIDAY));
    const saved = MarketManifest.parse(JSON.parse(readFileSync(join(root,".generated/market.json"),"utf8")));
    if (!filingInterval(saved.date, window, Date.now()))
      report.activity = await probeActivity(saved.date,window.session);
  }
  writeFileSync(out, JSON.stringify(SecProbeReport.parse(report)) + "\n", { flag: "wx", mode: 0o600 });
  // Source holds are handled by the evaluator alongside the other feeds.
  if (report.error) console.error(report.error);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) void main().catch(() => {
  console.error("SEC probe stopped. Use a trusted main run or local dry-run and --out with a new JSON path outside the checkout.");
  process.exitCode = 1;
});
