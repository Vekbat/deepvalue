// Run all browser and export checks on the production build in a disposable
// rehearsal. Run the same test programs as CI, with a fresh local port.
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

const home = process.env.DEEP_REHEARSAL;
assert(home && process.cwd() === join(home, "stage") && existsSync(join(home, ".isolated")));
assert.equal(process.env.DATA_MODE, "demo");
assert(!existsSync(".env.local") && !process.env.GITHUB_TOKEN && !process.env.SEC_CONTACT_EMAIL);
const expected = JSON.parse(readFileSync(".generated/market.json", "utf8"));
const host = "127.0.0.1";
const pending = createServer().listen(0, host);
await once(pending, "listening");
const port = String(pending.address().port);
const origin = "http://" + host + ":" + port;
await new Promise(resolve => pending.close(resolve));
const env = { ...process.env, PORT: port, CI: "true", CHECK_OUT: join(home, "screens"),
  TERMINAL_CHECK_DIR: join(home, "terminal-checks") };
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", host, "-p", port],
  { env, stdio: ["ignore", "inherit", "inherit"] });
const stop = () => { if (server.exitCode === null && !server.killed) server.kill("SIGTERM"); };
process.once("exit", stop);
process.once("SIGTERM", () => { stop(); process.exit(1); });
const closed = once(server, "close");
const failures = [];
try {
  let active;
  for (let i = 0; i < 50 && server.exitCode === null; i++) {
    const response = await fetch(origin + "/api/market-status", { signal: AbortSignal.timeout(3000),
      redirect: "error" }).catch(() => null);
    if (response?.ok) { active = await response.json(); break; }
    await wait(300);
  }
  assert.equal(active?.id, expected.id, "Rehearsal server did not load the staged snapshot");
  for (const [file, ...args] of [
    ["check/parity.cjs", origin], ["check/audit.cjs", origin], ["check/terminal.mjs"],
    ["check/terminalFlows.mjs"], ["check/memos.mjs"], ["check/market.mjs"], ["verifyExcelPane.mjs", origin],
    ["check/public.mjs", "--receipt", join(home, "smoke.json")],
  ]) {
    assert.equal(server.exitCode, null);
    try {
      execFileSync(process.execPath, ["scripts/" + file, ...args], { env, timeout: 8 * 60000, stdio: "inherit" });
    } catch { failures.push(file); }
  }
} finally {
  stop();
  const timeout = setTimeout(() => { if (server.exitCode === null) server.kill("SIGKILL"); }, 10000);
  await closed;
  clearTimeout(timeout);
}
assert.deepEqual(failures, [], "Staged browser checks failed");
const verified = JSON.parse(readFileSync(join(home, "smoke.json"), "utf8"));
assert.equal(verified.id, expected.id);
assert.equal(verified.key, expected.key);
