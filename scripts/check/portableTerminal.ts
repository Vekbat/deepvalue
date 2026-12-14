// Build the same wire data with V8's alternative power implementation.
// This checks cross-host numerical stability without rounding in the test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSnapshot, type Snapshot } from "../../src/terminal/data";

async function verify() {
  assert(process.execArgv.includes("--no-use-std-math-pow"), "Expected the alternate power implementation");
  const bytes = readFileSync(".generated/terminal.json", "utf8");
  const packaged: Snapshot = JSON.parse(bytes);
  const other = await buildSnapshot();
  assert.equal(other.rows.length, packaged.rows.length);
  for (const [i, row] of packaged.rows.entries()) {
    assert(JSON.stringify(other.rows[i]) === JSON.stringify(row), "Nonportable Terminal row " + row.ticker);
  }
  assert.equal(other.key, packaged.key, "Nonportable Terminal key");
  assert(bytes === JSON.stringify(other), "Nonportable Terminal payload");
  console.log("Verified alternate discount calculation for", other.rows.length, "Terminal rows", other.key);
}

void verify();
