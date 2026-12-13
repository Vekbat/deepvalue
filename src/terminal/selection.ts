import { COMPARE_LIMIT } from "@/components/landing/screen";
import type { ScreenRow } from "./catalog";

/** A full tray stays unchanged until the user chooses a specific slot to replace. */
export function toggleCompany(selected: string[], ticker: string) {
  if (selected.includes(ticker)) return selected.filter((t) => t !== ticker);
  if (selected.length >= COMPARE_LIMIT) return null;
  return [...selected, ticker];
}
export function replaceCompany(selected: string[], outgoing: string, ticker: string) {
  return selected.includes(ticker) ? selected : selected.map((t) => (t === outgoing ? ticker : t));
}
export function selectedSymbols(selected: string[], current?: string) {
  return selected.length ? selected : current ? [current] : [];
}

export function companyMatches(rows: ScreenRow[], request: string) {
  const q = request.trim().toLowerCase();
  if (!q) return [];
  const matches = rows.map((row) => {
    const t = row.ticker.toLowerCase(),
      name = row.name.toLowerCase();
    const rank =
      t === q ? 0 : name === q ? 1 : t.startsWith(q) ? 2 : name.startsWith(q) ? 3 : name.includes(q) ? 4 : 5;
    return { row, rank };
  });
  return matches
    .filter((m) => m.rank < 5)
    .sort((a, b) => a.rank - b.rank)
    .map((m) => m.row);
}
