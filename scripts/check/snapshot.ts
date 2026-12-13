/** Run after npm run build. An audit must reference the same inputs as the served terminal. */
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { buildSnapshot } from "../../src/terminal/data";
import { versionFolders } from "../../src/terminal/version";

async function verify() {
  const screen = await buildSnapshot();
  const { key } = screen;
  assert.equal(await readFile(".generated/terminal.json", "utf8"), JSON.stringify(screen), "Packaged screen differs from source");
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
