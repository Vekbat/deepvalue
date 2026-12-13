import { COMPARE_LIMIT } from "@/components/landing/screen";
import { filingUrl } from "@/data/model";
import type { ScreenRow } from "./catalog";
import type { Research } from "./data";
import { staleSnapshot } from "./inspectorView";
import { replaceCompany } from "./selection";

export type LinkedDesk = {
  rows: ScreenRow[];
  version: string;
  date: string | null;
  symbols: string[];
  onSymbolsChange: (next: string[]) => void;
};

export type Company = ScreenRow & { detail: Research };
export type Scope = Omit<LinkedDesk, "onSymbolsChange">;

export function researchSymbols(scope: string) {
  return scope
    .toUpperCase()
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
}

// A single addition belongs in the chosen existing slot, even when it was
// typed first. For a different group of five, let the analyst omit any one.
export function reviewReplacement(current: string[], requested: string[]) {
  if (requested.length !== COMPARE_LIMIT + 1 || new Set(requested).size !== requested.length) return null;
  const added = requested.filter((ticker) => !current.includes(ticker));
  const incoming = current.length === COMPARE_LIMIT && added.length === 1 ? added[0] : null;
  return {
    incoming,
    choices: (incoming ? current : requested).map((ticker) => ({
      ticker,
      symbols: incoming ? replaceCompany(current, ticker, incoming) : requested.filter((t) => t !== ticker),
    })),
  };
}

// Fail closed on a partial or reordered response. Only Terminal's saved rows
// can be requested. Private chart symbols never enter this path.
export async function loadCompanies(
  { rows, symbols, version, date }: Scope,
  signal: AbortSignal,
): Promise<Company[]> {
  const expected = symbols.map((ticker) => rows.find((r) => r.ticker === ticker && r.state !== "closed"));
  if (
    !symbols.length ||
    symbols.length > COMPARE_LIMIT ||
    new Set(symbols).size !== symbols.length ||
    expected.some((r) => !r)
  ) {
    throw Error("Choose one to four distinct companies with saved filings.");
  }
  const query = new URLSearchParams({ detail: "1", symbols: symbols.join(","), snapshot: version });
  const response = await fetch("/api/terminal?" + query, { signal });
  if (response.status === 409) throw Error(staleSnapshot);
  if (!response.ok) throw Error("Could not read the saved filings. Try again.");
  const data = await response.json();
  signal.throwIfAborted();
  if (data?.key !== version || data.date !== date) throw Error(staleSnapshot);
  if (!Array.isArray(data.results) || data.results.length !== symbols.length) {
    throw Error("Could not verify all requested filings.");
  }
  return expected.map((row, i) => {
    const result = data.results[i];
    const detail: Research | undefined = result?.detail;
    if (
      !row ||
      result?.ticker !== row.ticker ||
      result.cik !== row.cik ||
      detail?.ticker !== row.ticker ||
      detail.cik !== row.cik ||
      !detail.currency ||
      !Array.isArray(detail.history) ||
      !Array.isArray(detail.quarters) ||
      !Array.isArray(detail.filings) ||
      !Array.isArray(detail.docs) ||
      detail.docs.some((doc) => {
        const source = detail.filings.find((entry) => entry?.accession === doc?.accession);
        return (
          !source ||
          doc.filed !== source.filed ||
          doc.form !== source.form ||
          doc.url !== filingUrl(source.cik ?? detail.cik, source.accession)
        );
      }) ||
      (detail.peers && !Array.isArray(detail.peers.sets))
    ) {
      throw Error("Could not verify the saved filings for " + symbols[i] + ".");
    }
    // Keep quotes, warnings and model figures from the screen's own snapshot.
    return { ...row, detail };
  });
}
