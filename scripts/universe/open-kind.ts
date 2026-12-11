/**
 * Opens a kind's members for capture: every member of the index of this kind that is not covered becomes pending,
 * with its "not covered" reason cleared, so capture.ts, the report and the peers take it up. Does not refetch the
 * index (never run members.ts for this). Reads and writes the manifest only.
 *
 *   npx tsx scripts/universe/open-kind.ts bank|insurer|reit|parts
 */

import { fileURLToPath } from "node:url";
import { companyKind } from "../../src/data/kinds";
import { readManifest, writeManifest } from "./manifest";

async function main(): Promise<void> {
  const kind = process.argv[2];
  if (!kind || !["bank", "insurer", "reit", "parts"].includes(kind)) throw new Error("Name a kind: bank, insurer, reit or parts.");
  const manifest = await readManifest();
  const opened: string[] = [];
  for (const entry of manifest.entries) {
    if (companyKind(entry) !== kind || entry.state !== "not-covered") continue;
    entry.state = "pending";
    delete entry.reason;
    opened.push(entry.ticker);
  }
  await writeManifest(manifest);
  console.log(`${opened.length} ${kind} members now pending: ${opened.join(" ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
