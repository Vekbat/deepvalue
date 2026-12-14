import { marketManifest } from "../refresh/manifest";
/** Run after npm run build. An audit must reference the same inputs as the served terminal. */
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { buildSnapshot } from "../../src/terminal/data";
import { versionFolders } from "../../src/terminal/version";

async function verify() {
  const screen = await buildSnapshot();
  const { key } = screen;
  const { manifest, dependencies } = marketManifest(screen);
  assert.deepEqual(JSON.parse(await readFile(".generated/market.json", "utf8")), manifest, "Stale public manifest");
  assert.deepEqual(JSON.parse(await readFile(".generated/dependencies.json", "utf8")), dependencies, "Changed market dependencies");
  for (const [route, file] of [
    ["api/market-status/route", ".generated/market.json"],
    ["research/[ticker]/page", "src/ai/saved/research-2026-12-08.jsonl"],
  ]) {
    const trace = JSON.parse(await readFile(".next/server/app/" + route + ".js.nft.json", "utf8"));
    assert(trace.files.some((f: string) => f.endsWith("/" + file)), route + " trace lacks " + file);
  }
  const config = JSON.parse(await readFile(".next/required-server-files.json", "utf8"));
  assert.deepEqual(JSON.parse(config.config.env.NEXT_PUBLIC_MARKET_MANIFEST), manifest, "Bundled manifest differs");
  console.log("Verified browser manifest, public status and archive tracing", manifest.id);
  assert.equal(await readFile(".generated/terminal.json", "utf8"), JSON.stringify(screen), "Packaged screen differs from source");
  execFileSync(process.execPath, ["--no-use-std-math-pow", "--conditions=react-server", "--import", "tsx",
    "scripts/check/portableTerminal.ts"], { stdio: "inherit", timeout: 180_000 });
  const html = await readFile(".next/server/app/terminal.html", "utf8");
  const rendered = html.replaceAll('\\"', '"').match(/"treasury":".*?","key":"([a-f0-9]{16})"/)?.[1];
  assert.equal(rendered, key, "Built terminal and local audit must have the same snapshot");
  for (const route of ["terminal", "terminal/attribution"]) {
    const trace = JSON.parse(await readFile(".next/server/app/api/" + route + "/route.js.nft.json", "utf8"));
    assert(trace.files.some((f: string) => f.endsWith("/.generated/terminal.json")), route + " trace lacks the packaged screen");
    for (const folder of ["demo", ...versionFolders]) {
      const files: string[] = trace.files;
      assert(
        files.some((f) => f.includes("/src/data/" + folder + "/") && f.endsWith(".json")),
        route + " trace lacks " + folder,
      );
    }
  }
  console.log("Built terminal matches the audit and both API traces carry the saved data", key);
}
void verify();
