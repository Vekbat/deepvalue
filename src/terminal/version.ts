import "server-only";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Hash } from "node:crypto";

export const versionFolders = ["reference", "universe", "sector/text", "precedents", "precedents/kinds"] as const;

// JSON modules can be compiled to slightly different doubles by different bundlers.
// Identify the exact input bytes, independently of the order of directory enumeration.
export async function addReferenceInputs(hash: Hash) {
  const root = join(process.cwd(), "src/data");
  const files = ["demo/peers.json"];
  for (const folder of versionFolders) {
    for (const name of await readdir(join(root, folder))) {
      if (name.endsWith(".json") && name !== "logos.json") files.push(folder + "/" + name);
    }
  }
  for (const file of files.sort()) {
    hash
      .update(file)
      .update("\0")
      .update(await readFile(join(root, file)))
      .update("\0");
  }
}
