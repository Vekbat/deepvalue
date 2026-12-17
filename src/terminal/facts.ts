import type { CompanyFinancials, SourcedStatementSet } from "@/data/model";
import type { ScreenRow as Base } from "@/components/landing/screen";
import type { ScreenRow } from "./catalog";
import { savedMultiples } from "@/data/reference/peerMultiples";
import countries from "@/data/reference/countries.json";
import { coveringReport, latestPeriodic } from "@/data/universe/filingHolds";
const ratio = (a?: number | null, b?: number | null) => (a != null && b != null && b > 0 ? a / b : null);
const sum = (a?: number | null, b?: number | null) => (a != null && b != null ? a + b : null);
const diff = (a?: number | null, b?: number | null) => (a != null && b != null ? a - b : null);
export function enrich(row: Base, company: CompanyFinancials | null, cik: string): ScreenRow {
  const saved = row.kind === "operating" ? savedMultiples(row.ticker) : null;
  // A period mismatch also invalidates ratios that otherwise bypass the screen row.
  const m = saved?.exclusion ? null : saved;
  const l = m && company?.currency === "USD" ? company.ltm : null;
  const bs = l?.balanceSheet,
    cf = l?.cashFlowStatement,
    inc = l?.incomeStatement;
  const years = l ? company?.annual.incomeStatements : undefined;
  const change = ratio(years?.at(-1)?.ebitda?.value, years?.at(-2)?.ebitda?.value);
  const tax = ratio(inc?.incomeTaxExpense?.value, inc?.incomeBeforeTax?.value);
  const nopat =
    tax != null && tax >= 0 && tax <= 1 && inc?.operatingIncome ? inc.operatingIncome.value * (1 - tax) : null;
  const market =
    m?.dilutedShares != null && m.dilutedShares > 0 && row.price != null ? m.dilutedShares * row.price : null;
  // The statements' own filing: the issuer's latest 10-Q or 10-K, never an 8-K or another registrant's report they cite.
  const latest = company ? latestPeriodic(company.filings, company.identity.cik) : undefined;
  const spread = diff(row.valuation?.dcf, row.valuation?.evEbitda);
  return {
    ...row,
    priceToFfo: row.priceToFfo ?? null,
    cik,
    fiscalEnd: company?.annual.incomeStatements.at(-1)?.date ?? null,
    country: (countries.companies as Record<string, { countryCode: string }>)[row.ticker]?.countryCode ?? null,
    latestFiled: latest?.filed ?? null,
    accession: latest?.accession ?? null,
    retrievedAt: company?.source.retrievedAt ?? null,
    periodEnd: company?.ltm.incomeStatement?.date ?? null,
    // The issuer's own 10-Q or 10-K its figures run latest from: what a hold or note expires on (filingReflected).
    covers: company ? coveringReport(company) : null,
    revenue: m?.revenue ?? null,
    ebitda: m?.ebitda ?? null,
    enterprise: sum(market, m?.netDebtAndOtherClaims),
    evSales: ratio(sum(market, m?.netDebtAndOtherClaims), m?.revenue),
    leverage: ratio(bs?.netDebt?.value, m?.ebitda),
    gross: ratio(inc?.grossProfit?.value, inc?.revenue?.value),
    coverage:
      inc?.interestExpense?.source.kind === "derived" && /net interest/i.test(inc.interestExpense.source.formula)
        ? null
        : ratio(inc?.operatingIncome?.value, inc?.interestExpense?.value),
    fcfYield: ratio(sum(cf?.operatingCashFlow?.value, cf?.capitalExpenditure?.value), market),
    ebitdaGrowth: diff(change, 1),
    workingCapital: diff(bs?.totalCurrentAssets?.value, bs?.totalCurrentLiabilities?.value),
    roic: ratio(nopat, sum(bs?.totalStockholdersEquity?.value, bs?.netDebt?.value)),
    dispersion: spread === null ? null : ratio(Math.abs(spread), row.price),
  };
}
export function series(set: SourcedStatementSet) {
  return set.incomeStatements.map((i) => {
    const s = set.cashFlowStatements.find((f) => f.date === i.date);
    return {
      date: i.date,
      period: i.period,
      fiscalYear: i.fiscalYear,
      revenue: i.revenue,
      ebitda: i.ebitda,
      ocf: s?.operatingCashFlow ?? null,
      capex: s?.capitalExpenditure ?? null,
      operatingIncome: i.operatingIncome,
      da: i.depreciationAndAmortization,
      profit: i.netIncome,
    };
  });
}
