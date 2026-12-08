import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

/**
 * Golden files hold an engine's full output for a fixed input, captured before
 * the engines were merged. A test fails on any difference, however small, so a
 * refactor cannot change a result without the golden file changing in the diff.
 *
 * To re-capture on purpose: `npm run goldens:capture`, then review the diff.
 */

const GOLDEN_DIR = fileURLToPath(new URL("../golden/", import.meta.url));
const UPDATE = process.env.UPDATE_GOLDENS === "1";

/** JSON cannot carry NaN or ±Infinity; tag them so they survive the round trip. */
function encode(value: unknown): unknown {
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "__NaN__";
    if (value === Infinity) return "__Infinity__";
    if (value === -Infinity) return "__-Infinity__";
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) return value.map(encode);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) out[key] = encode(entry);
    }
    return out;
  }
  return value;
}

export function expectMatchesGolden(name: string, actual: unknown): void {
  const path = `${GOLDEN_DIR}${name}.json`;
  const encoded = JSON.parse(JSON.stringify(encode(actual))) as unknown;

  if (UPDATE) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(encoded, null, 2)}\n`);
    return;
  }

  if (!existsSync(path)) {
    throw new Error(
      `No golden file for "${name}". Run "npm run goldens:capture" and review the new file.`,
    );
  }

  const golden = JSON.parse(readFileSync(path, "utf8")) as unknown;
  expect(encoded).toEqual(golden);
}
