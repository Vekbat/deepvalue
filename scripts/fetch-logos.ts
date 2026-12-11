/**
 * Saves a logo for every company the app names, so the site serves them itself instead of asking Logo.dev on every
 * visit (Logo.dev's free plan allows 100 image requests a minute per visitor, which one fast scroll through the first
 * page's table can pass). Logo.dev permits storing and serving its logos from one's own site; the credit link in the
 * first page's foot stays.
 *
 *   LOGO_DEV_TOKEN=pk_... npm run logos:fetch             logos not yet saved
 *   LOGO_DEV_TOKEN=pk_... npm run logos:fetch -- --all    every logo again (after rebrands)
 *   LOGO_DEV_TOKEN=pk_... npm run logos:fetch -- NKE KO   only these
 *
 * The key is Logo.dev's publishable one. If it is restricted to the site's domains, LOGO_DEV_REFERER names one of them.
 * Writes public/logos/{TICKER}.webp (64px) and src/data/reference/logos.json, the list the app reads to know which
 * tickers have one; a company missing from it shows its initial.
 */
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../", import.meta.url);
const DIR = fileURLToPath(new URL("public/logos/", ROOT));
const LIST = fileURLToPath(new URL("src/data/reference/logos.json", ROOT));
/** Under Logo.dev's 100 a minute per address, with room for a browser on the same connection. */
const GAP_MS = 800;
const MAX_BYTES = 64 * 1024;
const TICKER = /^[A-Z0-9.-]{1,10}$/;

const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(fileURLToPath(new URL(path, ROOT)), "utf8")) as T;
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Deal targets whose ticker Logo.dev now answers with the acquirer's logo (J&J, HPE, Nokia): they show an initial. */
const ACQUIRED = new Set(["INFN", "ITCI", "JNPR"]);
/** Companies Logo.dev does not know by ticker, asked for by their web address instead. Check each logo by eye. */
const DOMAINS: Record<string, string> = { DUK: "duke-energy.com", VYLR: "vylor.com" };

/**
 * Every ticker the app may draw a logo for: the index's members, every peer list, the saved peers outside it, and the
 * targets in the library of precedent deals. A target's ticker can pass to a new company after the deal, so check those
 * logos against the target's name before committing them.
 */
async function tickers(): Promise<string[]> {
  const universe = await readJson<{ entries: { ticker: string }[] }>("src/data/universe/companies.json");
  const peerLists = await readJson<Record<string, { tickers: string[] }>>("src/data/universe/peers.json");
  const multiples = await readJson<{ companies: Record<string, unknown> }>("src/data/reference/peer-multiples.json");
  const saved = await readJson<{ peers: Record<string, unknown> }>("src/data/demo/peers.json");
  const deals = await readJson<{ deals: { ticker: string | null }[] }>("src/data/precedents/library.json");
  const all = new Set<string>([
    ...universe.entries.map((entry) => entry.ticker),
    ...Object.values(peerLists).flatMap((list) => list.tickers),
    ...Object.keys(multiples.companies),
    ...Object.keys(saved.peers),
    ...deals.deals.flatMap((deal) => (deal.ticker ? [deal.ticker] : [])),
  ]);
  return [...all]
    .map((ticker) => ticker.toUpperCase())
    .filter((ticker) => TICKER.test(ticker) && !ACQUIRED.has(ticker))
    .sort();
}

/** A WebP file starts "RIFF", four bytes of length, then "WEBP". Anything else is not kept. */
const isWebp = (bytes: Uint8Array): boolean =>
  bytes.length > 12 &&
  String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
  String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";

async function main(): Promise<void> {
  const token = process.env.LOGO_DEV_TOKEN?.trim();
  if (!token) throw new Error("Set LOGO_DEV_TOKEN to Logo.dev's publishable key.");
  const referer = process.env.LOGO_DEV_REFERER ?? "https://deepvalue-app.vercel.app/";
  const args = process.argv.slice(2);
  const refresh = args.includes("--all");
  const named = args.filter((arg) => !arg.startsWith("--")).map((arg) => arg.toUpperCase());

  await mkdir(DIR, { recursive: true });
  const everyTicker = await tickers();
  const wanted = named.length > 0 ? named : everyTicker;
  const previous = (await exists(LIST)) ? (await readJson<{ tickers: string[] }>("src/data/reference/logos.json")).tickers : [];
  const have = new Set(previous);
  const missing: string[] = [];

  for (const [index, ticker] of wanted.entries()) {
    const file = `${DIR}${ticker}.webp`;
    if (!refresh && named.length === 0 && (await exists(file))) {
      have.add(ticker);
      continue;
    }
    const path = DOMAINS[ticker] ? encodeURIComponent(DOMAINS[ticker]) : `ticker/${encodeURIComponent(ticker)}`;
    const url = `https://img.logo.dev/${path}?token=${encodeURIComponent(token)}&size=64&format=webp&fallback=404`;
    let response = await fetch(url, { headers: { Referer: referer } });
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after") ?? 60);
      console.log(`Logo.dev asked for a pause of ${wait}s at ${ticker}.`);
      await sleep((wait + 1) * 1000);
      response = await fetch(url, { headers: { Referer: referer } });
    }
    if (response.status === 404) {
      missing.push(ticker);
      have.delete(ticker);
    } else if (!response.ok) {
      throw new Error(`Logo.dev answered ${response.status} for ${ticker}; stopping, nothing past it is changed.`);
    } else {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_BYTES || !isWebp(bytes)) throw new Error(`${ticker}: not a WebP image under 64 KB; not saved.`);
      await writeFile(file, bytes);
      have.add(ticker);
    }
    if ((index + 1) % 50 === 0) console.log(`${index + 1} of ${wanted.length}`);
    await sleep(GAP_MS);
  }

  const list = [...have].filter((ticker) => everyTicker.includes(ticker) || named.includes(ticker)).sort();
  await writeFile(
    LIST,
    `${JSON.stringify({ description: "Tickers with a logo saved in public/logos, from Logo.dev (https://www.logo.dev).", fetchedOn: new Date().toISOString().slice(0, 10), tickers: list }, null, 2)}\n`,
  );
  console.log(`${list.length} logos saved; none at Logo.dev for ${missing.length}: ${missing.join(" ") || "none"}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
