/**
 * Run in the isolated candidate checkout with frozen provider observations:
 *   npx tsx scripts/universe/listed-minorities.ts --input /path/to/observations.json
 * Raw Yahoo fundamentals lack a reliable publication timestamp. Require a
 * dated share release, ownership evidence and a completed action review.
 */
import { randomUUID } from "node:crypto";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildMinorities, LISTED_SUBSIDIARIES, type Closures } from "../refresh/minorities";
import { requirePublicMarketFeed } from "../refresh/marketData";
import { DEMO_DIR } from "./manifest";

export { LISTED_SUBSIDIARIES };
const OUT = fileURLToPath(new URL("../../src/data/reference/listedMinorities.json", import.meta.url));

export async function writeMinorities(path: string, raw: unknown, session: string, closures: Closures = {}) {
  // Frozen data needs the same rights as a live feed before it enters the tracked app file.
  if (resolve(path) === OUT) {
    if (!raw || typeof raw !== "object" || !("provider" in raw) || raw.provider !== "Yahoo Finance") {
      throw Error("Expected approved public minority evidence");
    }
    requirePublicMarketFeed(raw.provider);
  }
  const complete = buildMinorities(raw,session,closures);
  const temporary = path + "." + randomUUID() + ".tmp";
  await writeFile(temporary, JSON.stringify(complete,null,1) + "\n", {flag:"wx"});
  await rename(temporary,path);
}

async function main() {
  const { values } = parseArgs({ options:{ date:{type:"string"}, input:{type:"string"} } });
  if (!values.input || (await stat(values.input)).size > 1e6) throw Error("Expected --input with frozen minority evidence (up to 1 MB)");
  let date = values.date;
  for (const {parent} of LISTED_SUBSIDIARIES) {
    const {quote} = JSON.parse(await readFile(DEMO_DIR + parent + ".json","utf8"));
    if (quote?.ticker !== parent || !quote.asOf || (date && date !== quote.asOf)) throw Error(parent + " missing or mismatched parent quote");
    date = quote.asOf;
  }
  if (!date) throw Error("Missing parent date");
  await writeMinorities(OUT, JSON.parse(await readFile(values.input,"utf8")),date);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error("Listed minority evidence failed. Prior file retained.");
    process.exitCode = 1;
  });
}
