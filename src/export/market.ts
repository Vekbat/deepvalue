import { builtManifest } from "@/data/marketStatus";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";

type Manifest = NonNullable<ReturnType<typeof builtManifest>>;
export type SourceLine = [label: string, value: string];
export type CompanySources = { demoFinancials: boolean; demoPrices: boolean; marketID?: string };

function release(m: Manifest): SourceLine[] {
  return [
    ["Saved close", m.date],
    ["Terminal snapshot", m.key],
    ["Market manifest", m.id],
    ["Source dates", `US Treasury ${m.treasury} · Index membership ${m.membership} · Beta week starts ${m.betaWeek}. Dates differ across sources.`],
  ];
}

// Identify the saved inputs, never the analyst's edits or an uploaded model.
// Compare an ID from the server-rendered company as well as its quote date:
// a corrected release may reuse the same session.
// A carried company (scripts/refresh/carried.ts, `carriedAsOf` from its hold) is matched to the release on its carried
// date: its values are that earlier release's by design, so the workbook names both dates and asks for no reload. A
// carried peer is dated the same way (its `carriedAsOf`).
export function companySources(
  sources: CompanySources,
  company: CompanyFinancials,
  quote: MarketQuote | null,
  peers: { price: number | null; priceAsOf: string | null; carriedAsOf?: string }[],
  carriedAsOf?: string | null,
): SourceLine[] {
  if (!sources.demoFinancials || !sources.demoPrices || !quote || quote.manual || company.report) return [];
  const manifest = builtManifest();
  if (!manifest && !sources.marketID) return [];
  const close = carriedAsOf ?? manifest?.date;
  if (!manifest || manifest.id !== sources.marketID || close !== quote.asOf || (carriedAsOf && carriedAsOf >= manifest.date) ||
      quote.ticker !== company.identity.ticker || peers.some(p => p.price !== null && p.priceAsOf !== (p.carriedAsOf ?? manifest.date))) {
    return [["Market manifest", "Could not match this model to one saved snapshot. Save edits and reload to compare the latest data."]];
  }
  return carriedAsOf ? carriedRelease(manifest, carriedAsOf) : release(manifest);
}

// A carried company's workbook dates every input it uses to its carried release: the release's own close and Treasury
// date are named only as ones this company does not use, so no line reads as the date of its values.
function carriedRelease(m: Manifest, carriedAsOf: string): SourceLine[] {
  return [
    ["Values as of", carriedAsOf + ": this company is not updated in the " + m.date + " release. Its statements, close and risk-free rate are those its " + carriedAsOf + " release published."],
    ["Release", m.date + ", carrying this company's " + carriedAsOf + " values"],
    ["Terminal snapshot", m.key],
    ["Market manifest", m.id],
    ["Source dates", `Close ${carriedAsOf} and risk-free rate (dated in its row below) from the ${carriedAsOf} release · Index membership ${m.membership}. ` +
      `This release's ${m.date} close, US Treasury ${m.treasury} and beta week from ${m.betaWeek} are not used for this company.`],
  ];
}

type TerminalPage = { key: string; date: string | null };

// A null page means a private price import. Its observations have their own
// dates and must never acquire a public snapshot ID.
export function terminalSources(page: TerminalPage | null): string[] {
  if (!page) return [];
  const manifest = builtManifest();
  if (manifest && page.key === manifest.key && page.date === manifest.date) {
    return release(manifest).map(([label, value]) => label + " · " + value);
  }
  return [
    "Terminal snapshot · " + page.key,
    "Saved close · " + (page.date ?? "date unavailable"),
    "Matching market manifest unavailable.",
  ];
}

// Coverage already prints its own key, session and all three source dates.
export function coverageManifest(page: TerminalPage & { treasury: string; membership: string; beta: string }) {
  const manifest = builtManifest();
  return manifest && page.key === manifest.key && page.date === manifest.date &&
    page.treasury === manifest.treasury && page.membership === manifest.membership && page.beta === manifest.betaWeek
    ? "Market manifest · " + manifest.id
    : "Matching market manifest unavailable.";
}

// Transactions use a bundled historical library, independent of price dates.
export function transactionSources(): string[] {
  const manifest = builtManifest();
  return manifest ? [
    "Library release · Market manifest " + manifest.id,
    `Terminal snapshot ${manifest.key} · Saved close ${manifest.date}. Transaction terms use their own announcement dates.`,
  ] : [];
}
