import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { filingHold } from "@/data/universe/filingHolds";
import baseline from "../../scripts/refresh/issuer-baseline.json";
import { probeSec, probeSuccessors, SecProbeReport } from "../../scripts/refresh/secProbe";

const fixture = "fixture@example.invalid";
const rows = baseline.map(r => ({ ...r, title: "Example issuer" }));
const directory = (list = rows) => JSON.stringify({ ...list });
const headers = { "content-type": "application/json; charset=utf-8" };
const response = (text = directory()) => new Response(text, { headers });

beforeEach(() => {
  for (const name of ["CI", "GITHUB_ACTIONS", "GITHUB_REF", "GITHUB_REPOSITORY", "GITHUB_EVENT_NAME"])
    vi.stubEnv(name, undefined);
  vi.stubEnv("MODE", "dry-run");
  vi.stubEnv("SEC_CONTACT_EMAIL", fixture);
});
afterEach(() => { vi.unstubAllEnvs(); });

it("checks all pinned securities against one bounded SEC request and returns only summary evidence", async () => {
  const body = directory(rows.map(r => ({ ...r, ticker: r.ticker.replace("-", ".").toLowerCase() })));
  const get = vi.fn<typeof fetch>(async () => response(body));
  const report = await probeSec(get);
  expect(get).toHaveBeenCalledExactlyOnceWith("https://www.sec.gov/files/company_tickers.json", {
    headers: { "User-Agent": "deepvalue " + fixture, Accept: "application/json" },
    signal: expect.any(AbortSignal), redirect: "manual", cache: "no-store",
  });
  expect(report).toEqual({
    schema: 1, success: true, invalid: false, retryable: false, retrieved: expect.any(String),
    digest: createHash("sha256").update(body).digest("hex"), expected: 537,
    matched: 537, blockers: [], error: null,
  });
  expect(new Date(report.retrieved).toISOString()).toBe(report.retrieved);
  for (const tamper of [
    { matched: 536 }, { expected: 536 }, { blockers: ["AAPL"] }, { digest: null },
    { retryable: true }, { invalid: true }, { raw: directory() }, { error: fixture },
  ]) expect(SecProbeReport.safeParse({ ...report, ...tamper }).success).toBe(false);
});

// Regression (Dec 18 2026, run 50550624715): one symbol the directory no longer confirmed (SYY, after Sysco's 8-K12B)
// returned success: false, and liveFilings stopped the whole release. A few unconfirmed symbols are now each issuer's
// own condition: the probe succeeds and details each, and the stage carries the issuers forward (carried.ts).
it("reports missing, reassigned and ambiguous symbols, including normalized share-class collisions, without failing", async () => {
  const collision = rows.find(r => r.ticker.includes("-"))!;
  const list = rows.filter(r => r.ticker !== "AAPL")
    .map(r => r.ticker === "MSFT" ? { ...r, cik_str: r.cik_str + 1, title: "Another <b>registrant</b>" } : r);
  list.push({ ...collision, ticker: collision.ticker.replace("-", ".") });
  const body = directory(list);
  const get = vi.fn(async () => response(body));
  const report = await probeSec(get);
  const pad = (cik: number) => String(cik).padStart(10, "0");
  const msft = rows.find(r => r.ticker === "MSFT")!, aapl = rows.find(r => r.ticker === "AAPL")!;
  expect(report).toMatchObject({
    success: true, invalid: false, retryable: false, error: null, matched: 534, expected: 537,
    digest: createHash("sha256").update(body).digest("hex"),
    blockers: ["AAPL", collision.ticker, "MSFT"].sort(),
  });
  expect(Object.fromEntries(report.identities!.map(i => [i.ticker, i]))).toEqual({
    AAPL: { ticker: "AAPL", cik: pad(aapl.cik_str), listed: [], filing: null },
    [collision.ticker]: { ticker: collision.ticker, cik: pad(collision.cik_str), filing: null,
      listed: [{ cik: pad(collision.cik_str), title: "Example issuer" }, { cik: pad(collision.cik_str), title: "Example issuer" }] },
    // A registrant name outside the safe alphabet is not repeated: the CIK alone names it.
    MSFT: { ticker: "MSFT", cik: pad(msft.cik_str), listed: [{ cik: pad(msft.cik_str + 1), title: null }], filing: null },
  });
  expect(get).toHaveBeenCalledTimes(1);
  for (const blockers of [["AAPL", "AAPL", "MSFT"], ["AAPL", "MSFT", fixture]])
    expect(SecProbeReport.safeParse({ ...report, blockers }).success).toBe(false);
  // Every unconfirmed symbol is detailed, and only those, each under its own pinned CIK.
  for (const identities of [undefined, report.identities!.slice(1), [...report.identities!, report.identities![0]],
    report.identities!.map(i => ({ ...i, cik: pad(msft.cik_str + 7) }))])
    expect(SecProbeReport.safeParse({ ...report, identities }).success).toBe(false);
  expect(SecProbeReport.safeParse({ ...report, success: false, error: "Missing, changed or ambiguous SEC issuers", invalid: true }).success).toBe(false);
});

it("holds the release when more symbols are unconfirmed than the containment limit allows", async () => {
  // The limit counts distinct issuers, even for multiple share classes.
  const held = new Set(rows.filter(r => filingHold(r.ticker)).map(r => r.cik_str));
  const fresh = rows.filter((r, i) => !held.has(r.cik_str) && rows.findIndex(s => s.cik_str === r.cik_str) === i);
  const gone = new Set(fresh.slice(0, 11).map(r => r.ticker));
  const body = directory(rows.filter(r => !gone.has(r.ticker)));
  const report = await probeSec(vi.fn(async () => response(body)));
  expect(report).toMatchObject({ success: false, invalid: true, retryable: false, matched: rows.length - 11,
    error: "Missing, changed or ambiguous SEC issuers", blockers: [...gone] });
  expect(report.identities).toBeUndefined();
  const ten = new Set(fresh.slice(0, 10).map(r => r.ticker));
  const within = await probeSec(vi.fn(async () => response(directory(rows.filter(r => !ten.has(r.ticker))))));
  expect(within).toMatchObject({ success: true, error: null, matched: rows.length - 10 });
  expect(within.identities).toHaveLength(10);
});

it("names Sysco's successor and its 8-K12B from the SEC's own submissions, and never maps SYY to it", async () => {
  const syy = rows.find(r => r.ticker === "SYY")!;
  expect(syy.cik_str).toBe(96021);
  const body = directory(rows.map(r => r.ticker === "SYY" ? { ...r, cik_str: 2134688, title: "Sysco Holdings Corp" } : r));
  const report = await probeSec(vi.fn(async () => response(body)));
  expect(report).toMatchObject({ success: true, blockers: ["SYY"], matched: 536 });
  expect(report.identities).toEqual([{ ticker: "SYY", cik: "0000096021", filing: null,
    listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }] }]);
  const submissions = { name: "Sysco Holdings Corp", filings: { recent: {
    form: ["8-K", "8-K12B", "S-8 POS"], accessionNumber: ["0001104659-26-137700", "0001104659-26-137625", "0001104659-26-137610"],
    filingDate: ["2026-12-17", "2026-12-16", "2026-12-16"],
  } } };
  const get = vi.fn<typeof fetch>(async () => response(JSON.stringify(submissions)));
  const named = await probeSuccessors(report.identities!, get);
  expect(get).toHaveBeenCalledExactlyOnceWith("https://data.sec.gov/submissions/CIK0002134688.json", expect.anything());
  expect(named).toEqual([{ ticker: "SYY", cik: "0000096021", listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }],
    filing: { form: "8-K12B", accession: "0001104659-26-137625", filed: "2026-12-16" } }]);
  // The pinned CIK stays the reviewed one: the successor is evidence for the note, never the issuer's new identity.
  expect(SecProbeReport.parse({ ...report, identities: named }).identities![0].cik).toBe("0000096021");
  // Unreadable submissions leave the filing out rather than fail the run.
  expect(await probeSuccessors(report.identities!, vi.fn(async () => response("{}")))).toEqual(report.identities);
});

it("rejects untrusted jobs, local weekly runs and invalid contacts before transport", async () => {
  const get = vi.fn(async () => response());
  for (const contact of [undefined, "bad", fixture + "\r\nInjected: value"]) {
    vi.stubEnv("SEC_CONTACT_EMAIL", contact);
    expect(await probeSec(get)).toMatchObject({ success: false, invalid: true, retryable: false, digest: null });
  }
  vi.stubEnv("SEC_CONTACT_EMAIL", fixture);
  vi.stubEnv("MODE", "weekly");
  await expect(probeSec(get)).rejects.toThrow("dry-run");
  vi.stubEnv("CI", "true");
  await expect(probeSec(get)).rejects.toThrow("trusted");
  vi.stubEnv("GITHUB_ACTIONS", "true");
  vi.stubEnv("GITHUB_REPOSITORY", "Vekbat/deepvalue");
  vi.stubEnv("GITHUB_REF", "refs/heads/main");
  vi.stubEnv("GITHUB_EVENT_NAME", "pull_request_target");
  await expect(probeSec(get)).rejects.toThrow("trusted");
  vi.stubEnv("GITHUB_EVENT_NAME", "schedule");
  vi.stubEnv("GITHUB_REF", "refs/heads/feature");
  await expect(probeSec(get)).rejects.toThrow("trusted");
  expect(get).not.toHaveBeenCalled();
});

it("fails closed on redirects, bad status or media type, malformed data and declared or streamed overflow", async () => {
  for (const res of [
    Response.redirect("https://example.invalid"), new Response(fixture, { status: 404 }),
    new Response(directory()), response("[]"), response("{}"), response(fixture),
    response(JSON.stringify({ "0": { ...rows[0], cik_str: "123" } })),
    response(JSON.stringify({ "0": { ...rows[0], title: "" } })),
    new Response(new Uint8Array([0xff]), { headers }),
    new Response(directory(), { headers: { ...headers, "content-length": "99999999" } }),
    new Response(new Uint8Array(4 * 1024 * 1024 + 1), { headers }),
  ]) {
    const get = vi.fn(async () => res);
    const report = await probeSec(get);
    expect(report).toMatchObject({ success: false, invalid: true, retryable: false, matched: 0, digest: null });
    expect(JSON.stringify(report)).not.toContain(fixture);
    expect(get).toHaveBeenCalledTimes(1);
  }
});

it("spaces attempts, honors Retry-After, and never returns transport errors or response text", async () => {
  const starts: number[] = [];
  const pause = vi.fn(async () => {});
  const get = vi.fn(async () => {
    starts.push(Date.now());
    if (starts.length === 1) return new Response(fixture, { status: 429, headers: { "retry-after": "3" } });
    throw Error(fixture);
  });
  const report = await probeSec(get, pause);
  expect(report).toMatchObject({ success: false, invalid: false, retryable: true, digest: null });
  expect(JSON.stringify(report)).not.toContain(fixture);
  expect(get).toHaveBeenCalledTimes(3);
  expect(pause).toHaveBeenNthCalledWith(1, 3000);
  expect(pause).toHaveBeenCalledTimes(2);
  for (const i of [1, 2]) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(125);
  const held = vi.fn(async () => new Response(null, {
    status: 503, headers: { "retry-after": new Date(Date.now() + 120_000).toUTCString() },
  }));
  expect((await probeSec(held, pause)).retryable).toBe(true);
  expect(held).toHaveBeenCalledTimes(1);
});

it("writes one fresh, private report outside the checkout even if the contact is absent", () => {
  const dir = mkdtempSync(join(tmpdir(), "sec-probe-"));
  const out = join(dir, "report.json");
  const cli = (...args: string[]) => spawnSync(process.execPath,
    ["--conditions=react-server", "--import", "tsx", "scripts/refresh/secProbe.ts", ...args],
    { env: { PATH: process.env.PATH, DATA_MODE: "demo", NODE_ENV: "test" }, encoding: "utf8" });
  try {
    expect(cli("--out", out).status).toBe(0);
    const text = readFileSync(out, "utf8");
    expect(SecProbeReport.parse(JSON.parse(text))).toMatchObject({ invalid: true, success: false, digest: null });
    expect(statSync(out).mode & 0o777).toBe(0o600);
    expect(cli("--out", out).status).toBe(1);
    expect(readFileSync(out, "utf8")).toBe(text);
    expect(cli("--out", "scripts/refresh/issuer-baseline.json").status).toBe(1);
    const invalid = cli("--out", join(dir, "other.json"), "--unexpected", fixture);
    expect(invalid.status).toBe(1);
    expect(invalid.stdout + invalid.stderr).not.toContain(fixture);
    expect(readdirSync(dir)).toEqual(["report.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);
