import type { CompanyFinancials } from "../model";

// Dell's 10-Q states an exact consolidated share count on its cover. Company
// Facts supplies only the rounded period-end balance. Preserve that balance
// in the quarter and use the later cover count for the current share bridge.
export function applyReviewedCover(c: CompanyFinancials, session: string) {
  const b = c.ltm.balanceSheet;
  if (c.identity.cik !== "0001571996" || c.identity.ticker !== "DELL" || c.currency !== "USD" ||
      b?.date !== "2026-10-30" || session <= "2026-12-08") return;
  const filing = c.filings.findIndex(f => f.accession === "0001571996-26-000054" && f.form === "10-Q" &&
    f.filed === "2026-12-08" && (!f.cik || f.cik === c.identity.cik));
  if (filing < 0) return;
  const existing = b.sharesOutstanding;
  if (existing?.source.kind !== "reported" || existing.source.filing !== filing) return;
  if (existing.source.end >= "2026-12-01") return;
  if (existing.source.tag !== "CommonStockSharesOutstanding" || existing.source.end !== b.date ||
    existing.value !== 631_000_000) throw Error("DELL period share count needs fresh cover review");
  // dei:EntityCommonStockSharesOutstanding f-24..26, classes C, A, B.
  const value = 305_575_956 + 276_744_341 + 41_211_855;
  if (value !== 623_532_152) throw Error("DELL cover class sum disagrees with printed total");
  c.ltm.balanceSheet = { ...b, sharesOutstanding: { value, source: {
    kind: "reported", taxonomy: "dei", tag: "EntityCommonStockSharesOutstanding", filing, end: "2026-12-01",
    note: "Cover total. Class C 305,575,956 + Class A 276,744,341 + Class B 41,211,855 shares.",
  } } };
}
