import manifest from "./manifest.json";

type Listing = { ticker: string; otherClasses?: readonly string[]; securityIds?: Readonly<Record<string, string>> };

// Every listed symbol of a covered company, by the ticker its workspace is saved under: another share class (GOOG,
// FOX, NWS) and its security IDs from the membership manifest, and the ticker itself.
const listings = new Map<string, string>(
  (manifest.entries as unknown as readonly Listing[]).flatMap(({ ticker, otherClasses = [], securityIds = {} }) =>
    [ticker, ...otherClasses, ...Object.keys(securityIds)].map((symbol): [string, string] => [symbol, ticker])),
);

/**
 * The covered company a symbol names: GOOG resolves to GOOGL, FOX to FOXA and NWS to NWSA, and a class written with a
 * dot (BRK.B) to its saved form (BRK-B). Any other symbol is returned in that form, upper case.
 */
export function workspaceSymbol(symbol: string): string {
  const listed = symbol.trim().toUpperCase().replaceAll(".", "-");
  return listings.get(listed) ?? listed;
}
