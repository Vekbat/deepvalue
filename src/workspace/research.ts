import "server-only";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import analyst from "@/ai/saved/analyst.json";
import issuers from "@/ai/saved/research-issuers.json";
import { MemoRequestSchema, MemoSchema } from "@/ai/memo";
import { memoCitations, memoSegments, memoText } from "@/ai/memoText";
import type { CompanyKind } from "@/data/kinds";
import type { KindMemoFact } from "./kinds/types";
import { evidenceKey, resolveBrief, type SavedBrief, unsupportedDates } from "./brief";
import { longDate } from "./format";
import { reviewedAsOf } from "./researchIndex";

// Extracted once from the checked models at 2230f1852b6036d540b102beb481a23ec5463733.
// The original evidence and review digests predate source and citation pinning.
// Bind those fields too. Neither the current universe nor --write can update this archive.
const ARCHIVE_SHA256 = "4350b4d57e93d20b43f9cdcfe8c565d0e4fa9d2616126a6cb0336c398662492f";
export interface Research {
  company: string;
  ticker: string;
  cik: string;
  asOf: string;
  currency: string;
  kind: CompanyKind;
  facts: KindMemoFact[];
  citations: ReturnType<typeof memoCitations>;
  digest: string;
  reviewDigest: string;
  method: string;
  filingDigest: string;
  thesisDigest: string;
}

const sha = (body: string) => createHash("sha256").update(body).digest("hex");
const drafts: Record<string, SavedBrief> = analyst;

export function readArchive() {
  const text = readFileSync(join(process.cwd(), "src/ai/saved/research-2026-12-08.jsonl"), "utf8");
  if (sha(text) !== ARCHIVE_SHA256) throw new Error("Historical research checksum mismatch");
  const entries = new Map<string, Research>();
  for (const line of text.trimEnd().split("\n")) {
    const row: Research = JSON.parse(line);
    if (entries.has(row.ticker) || reviewedAsOf(row.ticker, row.cik) !== row.asOf) throw new Error("Invalid historical issuer " + row.ticker);
    entries.set(row.ticker, row);
  }
  if (entries.size !== 500 || entries.size !== Object.keys(issuers).length || entries.size !== Object.keys(drafts).length) {
    throw new Error("Incomplete Dec 8 research archive");
  }
  return entries;
}

export async function verifyResearch(row: Research, draft = drafts[row.ticker]) {
  const { ticker, facts, asOf, kind } = row;
  const invalid = () => new Error("Invalid research evidence for " + ticker);
  if (reviewedAsOf(ticker, row.cik) !== asOf || !MemoRequestSchema.safeParse(row).success) throw invalid();
  const operating = kind === "operating";
  const price = operating ? facts.find(f => f.label === "Share price, " + longDate(asOf)) : facts.at(-1);
  if (price?.source?.kind !== "market" || price.source.asOf !== asOf || !price.source.source ||
      !/^\$[\d,]+\.\d{2}$/.test(price.value) || row.currency !== "USD") throw invalid();
  // Specialist reviews bound the quote in the key and added its formatted
  // display as a final fact for citations. Preserve that exact distinction.
  const close = Number(price.value.slice(1).replaceAll(",", ""));
  if (!(close > 0 && Number.isFinite(close))) throw invalid();
  const key = operating ? ticker : JSON.stringify([ticker, close, asOf]);
  if (sha(evidenceKey(key, operating ? facts : facts.slice(0, -1))) !== row.digest) throw invalid();
  const brief = await resolveBrief(ticker, { digest: row.digest, reviewDigest: row.reviewDigest }, draft);
  if (!brief || !MemoSchema.safeParse(brief.memo).success || brief.savedOn !== "2026-12-12") throw invalid();
  const text = memoText(brief.memo);
  const segments = memoSegments(text, row);
  if (segments.some(s => s.kind === "figure" && s.fact === null) || unsupportedDates(text, row).length ||
      JSON.stringify(memoCitations(segments)) !== JSON.stringify(row.citations)) throw invalid();
  return brief;
}

// The route never reads the active demo, quotes, settings or filing data.
let cached: Map<string, Research> | undefined;
export async function researchFor(ticker: string) {
  if (!Object.hasOwn(issuers, ticker)) return null;
  cached ??= readArchive();
  const row = cached.get(ticker);
  if (!row) return null;
  const brief = await verifyResearch(row);
  return { row, memo: brief.memo, savedOn: brief.savedOn };
}
