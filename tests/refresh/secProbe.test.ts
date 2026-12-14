import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import baseline from "../../scripts/refresh/issuer-baseline.json";
import { probeSec, SecProbeReport } from "../../scripts/refresh/secProbe";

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

it("blocks missing, reassigned and ambiguous symbols, including normalized share-class collisions", async () => {
  const collision = rows.find(r => r.ticker.includes("-"))!;
  const list = rows.filter(r => r.ticker !== "AAPL")
    .map(r => r.ticker === "MSFT" ? { ...r, cik_str: r.cik_str + 1 } : r);
  list.push({ ...collision, ticker: collision.ticker.replace("-", ".") });
  const body = directory(list);
  const get = vi.fn(async () => response(body));
  const report = await probeSec(get);
  expect(report).toMatchObject({
    success: false, invalid: true, retryable: false, matched: 534, expected: 537,
    digest: createHash("sha256").update(body).digest("hex"),
    blockers: ["AAPL", collision.ticker, "MSFT"].sort(),
  });
  expect(get).toHaveBeenCalledTimes(1);
  for (const blockers of [["AAPL", "AAPL", "MSFT"], ["AAPL", "MSFT", fixture]])
    expect(SecProbeReport.safeParse({ ...report, blockers }).success).toBe(false);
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
