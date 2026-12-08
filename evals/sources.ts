// =============================================================================
// EVALUATION SOURCES
// Fetches the text of each deal announcement from SEC EDGAR and keeps a local
// copy, so an evaluation run reads the same text each time. The texts are
// companies' press releases: they are fetched, not committed.
// =============================================================================

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const CACHE = fileURLToPath(new URL("./.cache/", import.meta.url));

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  lsquo: "'", rsquo: "'", sbquo: "'", ldquo: '"', rdquo: '"', bdquo: '"',
  ndash: "-", mdash: "-", minus: "-", hellip: "...", bull: "*", middot: "*",
  reg: "(R)", trade: "(TM)", copy: "(C)", sect: "section", deg: " degrees", frac12: "1/2",
};

/** Older filings number their punctuation in the Windows character set; these are the ones that matter. */
const WINDOWS_PUNCTUATION: Record<number, string> = { 145: "'", 146: "'", 147: '"', 148: '"', 149: "*", 150: "-", 151: "-", 153: "(TM)", 160: " " };

const fromCode = (code: number): string => WINDOWS_PUNCTUATION[code] ?? String.fromCodePoint(code);

/** The words of an HTML page: tags dropped, entities decoded, one paragraph per line. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, code: string) => fromCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => fromCode(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** The text at an SEC URL, from the local copy when there is one. Needs SEC_CONTACT_EMAIL to fetch. */
export async function sourceText(id: string, url: string, refresh = false): Promise<string> {
  const file = `${CACHE}${id}.txt`;
  if (!refresh) {
    try {
      return await readFile(file, "utf8");
    } catch {
      // Not fetched yet.
    }
  }
  const contact = process.env.SEC_CONTACT_EMAIL;
  if (!contact) throw new Error("Set SEC_CONTACT_EMAIL in .env.local: the SEC asks automated clients to identify themselves.");
  if (!url.startsWith("https://www.sec.gov/Archives/")) throw new Error(`Not an SEC archive address: ${url}`);
  const response = await fetch(url, { headers: { "User-Agent": `ValuationToolkit ${contact}` } });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const text = htmlToText(await response.text());
  await mkdir(CACHE, { recursive: true });
  await writeFile(file, text);
  return text;
}
