import "server-only";
import { economicHash } from "../data/contentDigest";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Hash } from "node:crypto";

export const versionFolders = ["reference", "universe", "sector/text", "precedents", "precedents/kinds"] as const;

// JSON modules can be compiled to slightly different doubles by different bundlers.
// Hash the source records before bundling. Fetch timestamps are not observations.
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
      .update(economicHash(await readFile(join(root, file), "utf8")))
      .update("\0");
  }
}
