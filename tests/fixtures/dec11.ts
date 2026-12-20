// Byte-identical inputs from dff501d6da130d85d48615f014b1bc86a40f86b5.
// dec11/{ticker}.json comes from src/data/demo, rates and peers from src/data/reference,
// companies.json from src/data/universe and reit-lines.json from src/data/sector/text. Return a fresh copy for mutation tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CompanySnapshot } from "@/data/providers/demo";

export function dec11File(ticker: string) {
  return readFileSync(join(__dirname, "dec11", ticker + ".json"), "utf8");
}

export function dec11Snapshot(ticker: string): CompanySnapshot {
  return JSON.parse(dec11File(ticker));
}
