// The index stores no filing prose. Each group was located in the cached SEC
// document with its original parser. Spans are [start, length] in normalized
// UTF-16 code units. The digest binds the ordered slices to their source and
// positions. Recheck every slice from raw HTML with:
// DATA_MODE=demo node_modules/.bin/tsx scripts/check/filingEvidence.ts
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { filingWords } from "@/data/sector/text/filingWords";
import { plain } from "../../../scripts/capture-precedents";
import { bankFilingText } from "../../../scripts/precedents/bank";
import { insurerFilingText } from "../../../scripts/precedents/insurer";
import { reitFilingText } from "../../../scripts/precedents/reit";
import proofs from "./proofs.json";

const parsers = { filingWords, plain, bankFilingText, insurerFilingText, reitFilingText };
type Parser = keyof typeof parsers;
type Source = { ticker: string; accession: string; url: string };
const hex = z.string().regex(/^[a-f0-9]{64}$/);
const excerptSchema = z.object({
  spans: z.array(z.tuple([z.int().nonnegative(), z.int().positive()])).min(1),
  digest: hex,
});
const documentSchema = z.object({
  ticker: z.string().min(1),
  parser: z.enum(["filingWords", "plain", "bankFilingText", "insurerFilingText", "reitFilingText"]),
  sha256: hex,
  excerpts: z.array(excerptSchema).min(1),
});
type Excerpt = z.infer<typeof excerptSchema>;
type Document = z.infer<typeof documentSchema>;
const secUrl = z.string().regex(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\/[\w.-]+$/);
const index = z.record(secUrl, documentSchema).parse(proofs);
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const cacheDirs = [process.env.EDGAR_CACHE_DIR, join(homedir(), "deepvalue-work", "edgar-cache"), join(tmpdir(), "deepvalue-edgar-cache")];

function cachedPath(url: string) {
  const name = sha256(url).slice(0, 32) + ".json";
  for (const dir of cacheDirs) {
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
}

function digest(url: string, doc: Document, excerpt: Excerpt, words: string[]) {
  return sha256(JSON.stringify([url, doc.ticker, doc.parser, doc.sha256, excerpt.spans, words]));
}

// This path does not consult any target quotes, values or candidates.
function readDocument(url: string, doc: Document, path: string) {
  const html: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof html !== "string" || sha256(html) !== doc.sha256) throw new Error(`Cached document digest mismatch: ${url}`);
  const text = parsers[doc.parser](html);
  for (const excerpt of doc.excerpts) {
    const words = excerpt.spans.map(([start, length]) => text.slice(start, start + length));
    if (digest(url, doc, excerpt, words) !== excerpt.digest) throw new Error(`Filing slice mismatch: ${url}`);
  }
  return text;
}

export function verifyAllCachedFilings() {
  if (!Object.keys(index).length) throw new Error("Missing filing evidence index");
  let excerpts = 0;
  let spans = 0;
  for (const [url, doc] of Object.entries(index)) {
    const path = cachedPath(url);
    if (!path) throw new Error(`Missing full filing: ${url}`);
    readDocument(url, doc, path);
    excerpts += doc.excerpts.length;
    for (const excerpt of doc.excerpts) spans += excerpt.spans.length;
  }
  return { documents: Object.keys(index).length, excerpts, spans };
}

export function filingEvidence({ ticker, accession, url }: Source, parser: Parser) {
  const path = cachedPath(url);
  return {
    scope: path ? "full filing + excerpt proof" : "excerpt proof only",
    verify(words: string[]) {
      const doc = index[url];
      const validAccession = /^\d{10}-\d{2}-\d{6}$/.test(accession) && url.includes(`/${accession.replaceAll("-", "")}/`);
      if (!doc || doc.ticker !== ticker || doc.parser !== parser || !validAccession) {
        throw new Error(`Unverified filing identity: ${ticker} ${accession} ${url}`);
      }
      const excerpt = doc.excerpts.find((group) => digest(url, doc, group, words) === group.digest);
      if (!excerpt || !words.length) throw new Error(`Unverified excerpt: ${ticker} ${url}`);
      const full = path ? readDocument(url, doc, path) : null;
      if (full !== null) {
        for (const word of words) {
          if (!full.includes(word)) throw new Error(`Missing passage: ${ticker} ${url}`);
        }
      }
      // Candidate validators use substring searches. Separate the authenticated
      // excerpts so a match cannot accidentally cross a passage boundary.
      return { full, candidateText: full ?? words.join("\0"), offsets: excerpt.spans.map(([start]) => start) };
    },
  };
}
