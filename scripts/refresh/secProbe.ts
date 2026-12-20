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
import { overLimit } from "./containment";
import savedRegister from "../../src/data/universe/pending-filings.json";
import { REGISTRANT, type PendingFilings } from "./pendingFilings";
import members from "../../src/data/universe/manifest.json";

const endpoint = "https://www.sec.gov/files/company_tickers.json";
const maxBytes = 4 * 1024 * 1024;
const budget = 90_000;
const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const pins = new Map(baseline.map(row => [row.ticker, row.cik_str]));
const errors = {
  contact: "A valid SEC contact is required",
  temporary: "SEC ticker directory temporarily unavailable",
  invalid: "Invalid SEC ticker directory response",
  mismatch: "Missing, changed or ambiguous SEC issuers",
} as const;

const cik = z.string().regex(/^\d{10}$/);
/**
 * One pinned symbol the directory no longer confirms (owner policy, Dec 20 2026): its pinned CIK, what the SEC lists for
 * it now (none: missing; another CIK: changed; several: ambiguous), each registrant's name only where it is in the safe
 * alphabet (REGISTRANT), and the successor's 8-K12B or 8-K12G3 when the SEC lists one (probeSuccessors). Public SEC
 * metadata only. It carries its issuer forward instead of holding the release (carried.ts).
 */
export const Identity = z.strictObject({
  ticker: z.string().refine(t => pins.has(t)),
  cik,
  listed: z.array(z.strictObject({ cik, title: z.string().regex(REGISTRANT).nullable() })).max(5),
  filing: z.strictObject({
    form: z.string().regex(/^8-K12(?:B|G3)(?:\/A)?$/), accession: z.string().regex(/^\d{10}-\d{2}-\d{6}$/), filed: z.iso.date(),
  }).nullable(),
}).refine(i => baseline.some(row => row.ticker === i.ticker && String(row.cik_str).padStart(10, "0") === i.cik) &&
  !(i.listed.length === 1 && i.listed[0].cik === i.cik) && (i.filing === null || (i.listed.length === 1 && i.listed[0].cik !== i.cik)));
export type Identity = z.infer<typeof Identity>;

// Only reviewed symbols, fixed messages and the SEC's own public metadata for an unconfirmed symbol can leave this
// process. A successful directory comparison says nothing about the availability of individual filings. A few symbols
// the directory no longer confirms (`blockers`, each detailed in `identities`) are a condition of those issuers, which
// are carried forward (carried.ts); more than the containment limit at once is a source problem, and holds the release.
export const SecProbeReport = z.strictObject({
  schema: z.literal(1), success: z.boolean(), invalid: z.boolean(), retryable: z.boolean(),
  retrieved: z.iso.datetime(), digest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  expected: z.literal(baseline.length), matched: z.int().min(0).max(baseline.length),
  blockers: z.array(z.string().refine(t => pins.has(t))).max(baseline.length),
  identities: z.array(Identity).max(baseline.length).optional(),
  error: z.enum(errors).nullable(), activity: Activity.optional(),
}).refine(r => {
  if (r.activity && (!r.success || r.activity.sampled < r.retrieved)) return false;
  if (r.success !== (r.error === null) || r.retryable !== (r.error === errors.temporary) ||
      r.invalid !== (!r.success && !r.retryable)) return false;
  if (r.success || r.error === errors.mismatch)
    return r.digest !== null && r.matched + r.blockers.length === r.expected &&
      new Set(r.blockers).size === r.blockers.length && r.success === !massMismatch(r.blockers) &&
      JSON.stringify((r.identities ?? []).map(i => i.ticker)) === JSON.stringify(r.success ? r.blockers : []);
  return r.digest === null && r.matched === 0 && !r.blockers.length && !r.identities?.length;
});
/** Count newly unconfirmed issuers once, including when they have multiple listed classes. */
export function massMismatch(blockers: readonly string[], prior: Pick<PendingFilings, "issuers"> = savedRegister as PendingFilings) {
  const continuing = new Set(prior.issuers.flatMap(i =>
    i.carry?.reasons.flatMap(r => r.kind === "identity" ? [Number(r.cik)] : []) ?? []));
  const newly = new Set(blockers.map(t => pins.get(t)).filter(cik => cik !== undefined && !continuing.has(cik)));
  return overLimit(newly.size, members.entries.length);
}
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
/**
 * The directory comparison: each pinned symbol the directory confirms under its pinned CIK, or not (`blockers`, detailed
 * in `identities` without the successor's filing), and the SHA-256 of the bytes compared. Pure, so the stage and the
 * proposal verifier replay it from the bytes the probe kept (replayIdentities).
 */
export function classifyDirectory(bytes: Uint8Array) {
  return compare(bytes);
}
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
    if (!pins.has(ticker)) continue;
    if (!candidates.has(ticker)) candidates.set(ticker, []);
    candidates.get(ticker)!.push(entry);
  }
  const blockers: string[] = [];
  const identities: Identity[] = [];
  for (const { ticker, cik_str } of baseline) {
    const pinnedCik = String(cik_str).padStart(10, "0");
    const listed = candidates.get(ticker) ?? [];
    try {
      checkIdentity(ticker, pinnedCik, listed);
    } catch {
      blockers.push(ticker);
      identities.push({ ticker, cik: pinnedCik, filing: null, listed: listed.slice(0, 5).map(row =>
        ({ cik: String(row.cik_str).padStart(10, "0"), title: registrantTitle(row.title) })) });
    }
  }
  return { blockers, identities, digest: createHash("sha256").update(bytes).digest("hex") };
}

/** A registrant's name for a page, or null where the SEC's title is not in the safe alphabet (REGISTRANT). */
export function registrantTitle(title: string): string | null {
  const name = title.replace(/\s+/g, " ").trim();
  return REGISTRANT.test(name) ? name : null;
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

function secLoader(get: typeof fetch) {
  const parsed = z.email().max(254).safeParse(process.env.SEC_CONTACT_EMAIL);
  if (!parsed.success) throw Error(errors.contact);
  const contact = parsed.data;
  return (path: "submissions" | "api/xbrl/companyfacts") => (cik: string) => {
    if (!/^\d{10}$/.test(cik)) throw Error("Invalid issuer");
    const url = "https://data.sec.gov/" + path + "/CIK" + cik + ".json";
    return requestSec(url,32 * 1024 * 1024,contact,get);
  };
}

// Fixed SEC host and validated numeric CIK only. The contact is never forwarded
// to another domain, to the build, or to the evaluator reading the report. An issuer
// whose identity the directory did not confirm (`skip`, its pinned CIKs) is not read:
// it is carried forward, and its filings wait for the reviewed identity.
export async function probeActivity(previous:string, session:string, get = fetch, skip: ReadonlySet<string> = new Set()) {
  assertTrusted();
  const load = secLoader(get);
  return inspectActivity(previous, session, load("submissions"), load("api/xbrl/companyfacts"), undefined, undefined, skip);
}

const succession = /^8-K12(?:B|G3)(?:\/A)?$/;
const recent = z.object({ filings: z.object({ recent: z.object({
  form: z.array(z.string()), accessionNumber: z.array(z.string()), filingDate: z.array(z.string()),
}) }) });
/** The latest 8-K12B or 8-K12G3 in a registrant's submissions page, or null where there is none or it cannot be read. */
export function successorFiling(bytes: Uint8Array): Identity["filing"] {
  try {
    const { filings: { recent: r } } = recent.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    const rows = r.form.map((form, i) => ({ form, accession: r.accessionNumber[i], filed: r.filingDate[i] }))
      .filter(row => succession.test(row.form) && /^\d{10}-\d{2}-\d{6}$/.test(row.accession ?? "") &&
        z.iso.date().safeParse(row.filed).success)
      .sort((a, b) => b.filed.localeCompare(a.filed) || b.accession.localeCompare(a.accession));
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * What the identity comparison read, kept with the evidence so the stage and the proposal verifier replay it
 * (replayIdentities): the directory's bytes, whose SHA-256 the probe report records, and each successor registrant's
 * submissions page the note's filing came from, by CIK. Base64, so the bytes are exactly the ones hashed. Public SEC data.
 */
/** Its file, beside the proposal's other evidence (runner temp, uploaded with the proposal). */
export const IDENTITY_EVIDENCE = "sec-identity.json";
export const IdentityEvidence = z.strictObject({
  directory: z.base64(),
  successors: z.record(cik, z.base64()),
});
export type IdentityEvidence = z.infer<typeof IdentityEvidence>;
/**
 * Replay the probe's identity classification from the bytes it kept (review round 2: a report naming SYY "missing",
 * beside the real digest of a directory that lists SYY under its pinned CIK, passed). The directory must hash to the
 * report's digest, and its comparison must give the report's blockers, identities and match count; each identity's
 * filing must be the one its successor's kept page gives, and no other page may be kept.
 */
export function replayIdentities(report: SecProbeReport, evidence: IdentityEvidence) {
  const bytes = Buffer.from(evidence.directory, "base64");
  if (createHash("sha256").update(bytes).digest("hex") !== report.digest) throw Error("SEC directory differs from the report's digest");
  const { blockers, identities } = compare(bytes);
  const successors = new Map(Object.entries(evidence.successors));
  const expected = identities.map(identity => {
    const page = identity.listed.length === 1 ? successors.get(identity.listed[0].cik) : undefined;
    return Identity.parse({ ...identity, filing: page === undefined ? null : successorFiling(Buffer.from(page, "base64")) });
  });
  const single = new Set(identities.flatMap(i => i.listed.length === 1 ? [i.listed[0].cik] : []));
  if ([...successors.keys()].some(c => !single.has(c))) throw Error("SEC identity evidence keeps a page no identity names");
  if (JSON.stringify(report.blockers) !== JSON.stringify(blockers) || report.matched !== baseline.length - blockers.length ||
      JSON.stringify(report.identities ?? []) !== JSON.stringify(report.success ? expected : []))
    throw Error("SEC identity classification differs from the directory");
}
/**
 * The successor's own record of the change, for the note on the carried issuer's page: the latest 8-K12B or 8-K12G3 in
 * the submissions of the one other registrant the directory now lists for a symbol. Its metadata only, from the fixed SEC
 * host. Anything unreadable leaves `filing` null, and the note names the registrant without it.
 */
export async function probeSuccessors(identities: readonly Identity[], get = fetch,
  keep: (cik: string, bytes: Uint8Array) => void = () => {}): Promise<Identity[]> {
  assertTrusted();
  const load = secLoader(get)("submissions");
  const out: Identity[] = [];
  for (const identity of identities) {
    if (identity.listed.length !== 1) { out.push(identity); continue; }
    let filing: Identity["filing"] = null;
    try {
      const bytes = await load(identity.listed[0].cik);
      // Kept for the replay (IdentityEvidence), whatever it gives.
      keep(identity.listed[0].cik, bytes);
      filing = successorFiling(bytes);
    } catch (error) {
      // A rate limit or outage stops the run, to be retried; anything else only leaves the note without the filing.
      if (error instanceof Transient) throw error;
    }
    out.push(Identity.parse({ ...identity, filing }));
  }
  return out;
}

export async function probeSec(get = fetch, pause?: (ms: number) => Promise<void>,
  keep: (bytes: Uint8Array) => void = () => {}): Promise<SecProbeReport> {
  assertTrusted();
  const report = (error: SecProbeReport["error"], digest: string | null = null, blockers: string[] = [],
    identities: Identity[] = []) =>
    SecProbeReport.parse({
      schema: 1, success: !error, invalid: !!error && error !== errors.temporary,
      retryable: error === errors.temporary, retrieved: new Date().toISOString(), digest,
      expected: baseline.length, matched: digest ? baseline.length - blockers.length : 0, blockers,
      ...(error || !identities.length ? {} : { identities }), error,
    });
  const contact = z.email().max(254).safeParse(process.env.SEC_CONTACT_EMAIL);
  if (!contact.success) return report(errors.contact);
  try {
    const bytes = await requestSec(endpoint, maxBytes, contact.data, get, pause);
    const { digest, blockers, identities } = compare(bytes);
    // The directory as compared, for the replay (IdentityEvidence).
    keep(bytes);
    // A few unconfirmed symbols carry their issuers (carried.ts); more than the containment limit is the directory's fault.
    return report(massMismatch(blockers) ? errors.mismatch : null, digest, blockers, identities);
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
    if (!filingInterval(saved.date, window, Date.now())) {
      report.identities = await probeSuccessors(report.identities ?? []);
      report.activity = await probeActivity(saved.date,window.session,fetch,new Set(report.identities.map(i => i.cik)));
    }
  }
  writeFileSync(out, JSON.stringify(SecProbeReport.parse(report)) + "\n", { flag: "wx", mode: 0o600 });
  // Source holds are handled by the evaluator alongside the other feeds.
  if (report.error) console.error(report.error);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) void main().catch(() => {
  console.error("SEC probe stopped. Use a trusted main run or local dry-run and --out with a new JSON path outside the checkout.");
  process.exitCode = 1;
});
