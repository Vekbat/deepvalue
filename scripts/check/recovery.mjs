// One local origin, two independently built checkouts. A failed verifier
// must leave enough evidence to restore the old build without rebuilding it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

const home = process.env.DEEP_REHEARSAL;
assert(home && realpathSync(home) === home && /^deepvalue-rehearsal-[a-zA-Z0-9]+$/.test(basename(home)));
assert.equal(process.cwd(), join(home, "stage"));
assert.equal(process.env.DATA_MODE, "demo");
assert.equal(process.argv.length, 2);
const env = { HOME: home, TMPDIR: home, DEEP_REHEARSAL: home, PATH: process.env.PATH,
  DATA_MODE: "demo", NEXT_TELEMETRY_DISABLED: "1", CI: "true", TZ: "UTC", LANG: "en_US.UTF-8",
  GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file", GIT_NO_LAZY_FETCH: "1",
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH };
function local(path) {
  const file = join(home, path);
  assert.equal(realpathSync(file), file, "Unexpected link in rehearsal");
  return file;
}
const read = path => JSON.parse(readFileSync(local(path), "utf8"));
const save = (path, data) => writeFileSync(join(home, path), JSON.stringify(data) + "\n", { flag: "wx", mode: 0o600 });
const base = readFileSync(local(".isolated"), "utf8");
assert.match(base, /^[a-f0-9]{40}$/);
const report = read("rehearsal.json");
assert(report.schema === 1 && report.mode === "rehearsal" && report.eligible === false);
function checkout(name, expected, date) {
  const cwd = local(name);
  for (const path of [".git", ".next/BUILD_ID", ".generated/terminal.json", "node_modules/next/dist/bin/next", "scripts/check/public.mjs"])
    local(join(name, path));
  assert(!readdirSync(cwd).some(file => /^\.env($|\.)/.test(file) && file !== ".env.example"));
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd, env, encoding: "utf8", timeout: 10000 }).trim(), base);
  const manifest = read(join(name, ".generated/market.json"));
  assert.deepEqual(manifest, expected);
  assert.equal(manifest.date, date);
  assert.match(manifest.id, /^[a-f0-9]{64}$/);
  assert.match(manifest.key, /^[a-f0-9]{16}$/);
  return { cwd, manifest };
}
const previous = checkout("previous", report.beforeManifest, "2026-12-08");
const stage = checkout("stage", report.afterManifest, "2026-12-18");
assert.notEqual(previous.manifest.id, stage.manifest.id);
assert.notEqual(previous.manifest.key, stage.manifest.key);

const host = "127.0.0.1";
const children = new Set();
function run(app, args, port, stdio) {
  const child = spawn(process.execPath, args, { cwd: app.cwd, env: { ...env, PORT: String(port) }, stdio });
  children.add(child);
  child.once("close", () => children.delete(child));
  return child;
}
function stop() {
  for (const child of children) child.kill("SIGKILL");
}
process.once("exit", stop);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));
const deadline = setTimeout(() => { console.error("Recovery timed out"); process.exit(1); }, 20 * 60000);
async function start(app) {
  // Let the OS bind the port atomically, then read the address Next announces.
  const child = run(app, ["node_modules/next/dist/bin/next", "start", "-H", host, "-p", "0"], 0, ["ignore", "pipe", "inherit"]);
  app.server = child;
  const lines = createInterface({ input: child.stdout });
  for await (const line of lines) {
    const match = line.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    if (match) { app.port = Number(match[1]); return; }
  }
  throw Error("No local Next server address");
}

let active = previous, inject = false;
const alias = createServer((req, res) => {
  if (inject && active === stage && req.url === "/api/market-status") {
    inject = false;
    res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end('{"error":"Rehearsal fault"}');
  }
  const upstream = request({ host, port: active.port, method: req.method, path: req.url, headers: req.headers }, response => {
    res.writeHead(response.statusCode, response.headers);
    response.on("error", () => res.destroy()).pipe(res);
  });
  upstream.on("error", () => res.destroy());
  req.on("error", () => upstream.destroy()).pipe(upstream);
});
const identity = ({ id, key, date }) => ({ id, key, date });
async function exercise(port) {
  const origin = "http://" + host + ":" + port;
  async function get(path, status = 200) {
    const response = await fetch(origin + "/api/" + path, { redirect: "error", signal: AbortSignal.timeout(30000) });
    assert.equal(response.status, status, path);
    const body = await response.json();
    if (status === 409) assert.deepEqual(Object.keys(body), ["error"]);
    return body;
  }
  async function verify(app, stale) {
    const { id, key, date } = app.manifest;
    const status = await get("market-status");
    assert.deepEqual(identity(status), { id, key, date });
    const terminal = await get("terminal?symbols=HCA&snapshot=" + key);
    assert.equal(terminal.key, key);
    assert.equal(terminal.date, date);
    const company = await get("company/HCA?snapshot=" + id);
    assert.equal(company.sources.marketID, id);
    assert.equal(company.quote.asOf, date);
    assert.equal(company.quote.price, terminal.results[0].price);
    await get("company/HCA?snapshot=" + stale.manifest.id, 409);
    await get("terminal?symbols=HCA&snapshot=" + stale.manifest.key, 409);
    return identity(status);
  }
  async function smoke(app, name, fault = false) {
    const receipt = join(home, name + ".json");
    assert(!existsSync(receipt));
    inject = fault;
    const child = run(app, ["scripts/check/public.mjs", "--receipt", receipt], port,
      ["ignore", "inherit", fault ? "pipe" : "inherit"]);
    let error = "";
    child.stderr?.on("data", bytes => { error += bytes; });
    const [code] = await once(child, "close");
    if (fault) {
      assert.equal(code, 1);
      assert.match(error, /market-status status 503/);
      assert(!inject && !existsSync(receipt));
      return;
    }
    assert.equal(code, 0, name + " verification failed");
    const proof = read(name + ".json");
    assert.equal(proof.origin, origin);
    assert.equal(proof.sha, base);
    assert.equal(proof.staleChecks, 5);
    assert.deepEqual(proof.browsers, [["chromium", 1366, 900], ["webkit", 390, 844], ["webkit", 844, 390]]);
    assert.deepEqual(identity(proof), identity(app.manifest));
  }
  const prior = await verify(previous, stage);
  const candidate = identity(stage.manifest);
  save("verification-pending.json", { base, prior, candidate });
  active = stage;
  await verify(stage, previous);
  await smoke(stage, "candidate-smoke");
  await smoke(stage, "interrupted-smoke", true);

  // The failed process left no successful receipt. Reconcile the actual
  // alias and saved targets before making the conditional reverse switch.
  const pending = read("verification-pending.json");
  assert.deepEqual(pending, { base, prior, candidate });
  assert.deepEqual(await verify(stage, previous), pending.candidate);
  assert.equal(active, stage, "Alias no longer belongs to the candidate");
  active = previous;
  await smoke(previous, "restored-smoke");
  const restored = await verify(previous, stage);
  assert.deepEqual(restored, pending.prior);
  assert(children.has(previous.server) && children.has(stage.server));
  save("recovery.json", { schema: 1, mode: "rehearsal", base, eligible: false,
    prior, candidate, interrupted: true, fault: 503, restored });
  console.log("Loopback recovery passed", prior.key, "->", candidate.key, "->", restored.key);
}

try {
  await start(previous);
  await start(stage);
  assert.notEqual(previous.port, stage.port);
  alias.listen(0, host);
  await once(alias, "listening");
  await exercise(alias.address().port);
} finally {
  clearTimeout(deadline);
  alias.close();
  alias.closeAllConnections();
  for (const child of children) child.kill("SIGTERM");
  setTimeout(stop, 10000).unref();
}
