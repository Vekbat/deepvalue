// A release that carries SYY (scripts/refresh/carried.ts) from the December 8, 2026 release into the committed one:
// the state Astra's review built by hand, where every surface and check must read SYY from its carry record and the
// stored values, never from this week's company file. The stored values are real: SYY's company file as the Dec 8
// release committed it, the Terminal row that release's prebuild published and the Treasury yield it used
// (tests/fixtures/carried). Only the carry itself is a fixture: the SEC directory listing it records is the one seen on
// Dec 18 (Sysco Holdings Corp, CIK 2134688), with no 8-K12B named, as if it had appeared before the committed release.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { digest, sha } from "@/data/contentDigest";
import type { FilingRegister } from "@/data/universe/filingHolds";
import type { CarriedStore } from "@/data/universe/carried";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";

const dir = join(__dirname, "../fixtures/carried");
/** SYY's company file as the Dec 8 release committed it, byte for byte. */
export const DEC8_COMPANY = readFileSync(join(dir, "SYY-2026-12-08.json"), "utf8");
const release = JSON.parse(readFileSync(join(dir, "release-2026-12-08.json"), "utf8")) as {
  row: Record<string, unknown> & { ticker: string; price: number; value: number; method: string; gap: number };
  riskFree: CarriedStore["issuers"][string]["riskFree"];
};
/** SYY's Terminal row as the Dec 8 release published it, and the rate that release used. */
export const DEC8_ROW = release.row;
export const DEC8_RATE = release.riskFree;
export const DEC8 = "2026-12-08";

// Read from disk, not imported: a test that mocks the saved register or store still builds on the committed ones.
const published = PendingFilings.parse(JSON.parse(readFileSync(join(__dirname, "../../src/data/universe/pending-filings.json"), "utf8")));
const publishedStore = JSON.parse(readFileSync(join(__dirname, "../../src/data/universe/carried.json"), "utf8")) as CarriedStore;
/** The committed release's date. */
export const RELEASE = published.asOf;
/**
 * The values the committed store keeps for each issuer the committed register carries, other than `except`: a release that
 * already carries members (the Dec 18 release carried five) publishes each from them, so a fixture that keeps the
 * register's other carries keeps their stored values too.
 */
export function committedCarries(except: readonly string[] = []): CarriedStore["issuers"] {
  return Object.fromEntries(Object.entries(publishedStore.issuers).filter(([ticker]) => !except.includes(ticker)));
}

/** The identity reason: the SEC directory lists SYY under its successor's CIK, not the one pinned for it. */
export const SYY_IDENTITY = {
  kind: "identity" as const, symbol: "SYY", cik: "0000096021", listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }], filing: null,
};

/**
 * The committed register with SYY carried since `since` from the Dec 8 release, its held headline that release's, and
 * the matching store, as the release dated `asOf` publishes them (a later `asOf`: the carry continuing). Any other issuer
 * the committed register carries stays carried, from the values the committed store keeps for it.
 */
export function carriedSyy(asOf: string = RELEASE, since: string = RELEASE): { register: FilingRegister; store: CarriedStore } {
  const issuer = {
    ticker: "SYY",
    held: { asOf: DEC8, price: DEC8_ROW.price, value: DEC8_ROW.value, method: DEC8_ROW.method, gap: DEC8_ROW.gap },
    events: [],
    carry: { since, reasons: [SYY_IDENTITY], from: { asOf: DEC8, snapshot: sha(DEC8_COMPANY), row: digest(DEC8_ROW) }, observed: DEC8 },
  };
  const register = PendingFilings.parse({
    ...published, asOf, issuers: [...published.issuers.filter(i => i.ticker !== "SYY"), issuer].sort((a, b) => a.ticker.localeCompare(b.ticker)),
  }) as FilingRegister;
  const store: CarriedStore = { schema: 1, asOf, issuers: { ...committedCarries(["SYY"]), SYY: { company: DEC8_COMPANY, row: DEC8_ROW, riskFree: DEC8_RATE } } };
  return { register, store };
}
