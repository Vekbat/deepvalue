import { filingUrl, type FilingRef, type SourcedValue } from "../../src/data/model";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import legacy from "./legacyFunding.json";
import { deriveFunding } from "./fundingSchedule";
import { isMarketDate } from "./marketData";

interface Funding {
  debtUSD: number;
  /** Only when the quoted share count alone omits exchangeable operating-company interests. */
  economicUnits?: number;
  convention: string;
}

/** A reproducible exception for beta only. Never fill the underlying statement with a proxy. */
export function fundingEvidence({ financials: f, quote }: CompanySnapshot):
    (Funding & FilingRef & { period: string; url: string }) | null {
  const { ticker, cik } = f.identity;
  const b = f.ltm.balanceSheet;
  if (!b || b.totalDebt != null || b.shortTermDebt != null || b.longTermDebt != null || b.netDebt != null
    || f.report || f.currency !== "USD" || f.source.provider !== "sec-edgar" || f.source.latestFiledPeriod !== b.date
    || !quote || quote.manual || quote.ticker !== ticker || !isMarketDate(quote.asOf)) return null;
  const anchor = b.totalAssets?.source;
  if (anchor?.kind !== "reported") return null;
  const filing = f.filings[anchor.filing];
  if (!filing || (filing.cik && filing.cik !== cik) || !/^10-[QK]$/.test(filing.form)
    || !/^\d{10}-\d{2}-\d{6}$/.test(filing.accession) || !isMarketDate(filing.filed)
    || b.date > filing.filed || filing.filed > quote.asOf
    || f.filings.some(x => /^10-[QK]/.test(x.form) && x.filed >= filing.filed && x.accession !== filing.accession)) return null;

  const fact = (item: SourcedValue | null | undefined, taxonomy: string, tag: string) =>
    item?.source.kind === "reported" && item.source.filing === anchor.filing && item.source.end === b.date
    && item.source.taxonomy === taxonomy && item.source.tag === tag && Number.isSafeInteger(item.value) && item.value > 0;
  if (!fact(b.totalAssets, "us-gaap", "Assets") || !fact(b.totalLiabilities, "us-gaap", "Liabilities")) return null;
  const evidence = (funding: Funding, document = "") => ({
    ...filing, period: b.date, url: filingUrl(cik, filing.accession) + document, ...funding,
  });

  // These issuers' own dimensional XBRL facts are already captured. Accept future
  // periods only with the same scope and matching filing on every component.
  const parts = f.sector?.kind === "parts" ? f.sector.ltm : null;
  const debt = parts?.corporateDebt;
  if (parts && parts.date === b.date && debt) {
    if (ticker === "ARES" && cik === "0001176948"
      && fact(debt, "filing", "us-gaap:LongTermDebt [ConsolidatedEntitiesAxis = ParentCompanyMember]")
      && parts.sharesOutstanding && parts.exchangeableUnits
      && fact(parts.sharesOutstanding, "filing", "us-gaap:CommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassAMember] + us-gaap:CommonStockSharesOutstanding [StatementClassOfStockAxis = NonvotingCommonStockMember]")
      && fact(parts.exchangeableUnits, "filing", "us-gaap:CommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassCMember]")) {
      return evidence({ debtUSD: debt.value, economicUnits: parts.sharesOutstanding.value + parts.exchangeableUnits.value,
        convention: "Manager debt obligations excluding consolidated funds, over all AOG units at the listed price." });
    }
    if (ticker === "KKR" && cik === "0001404912"
      && fact(debt, "filing", "us-gaap:DebtInstrumentCarryingAmount [LongtermDebtTypeAxis = SeniorNotesAndSubordinatedNotesMember, StatementBusinessSegmentsAxis = AssetManagementAndStrategicHoldingsSegmentsMember]")) {
      return evidence({ debtUSD: debt.value,
        convention: "Total KKR & KFN Notes, as tagged in the debt schedule. Excludes fund and insurance financing." });
    }
    if (ticker === "BRK-B" && cik === "0001067983"
      && fact(debt, "filing", "us-gaap:DebtAndCapitalLeaseObligations [ProductOrServiceAxis = InsuranceAndOtherMember]")) {
      const rail = parts.segments.find(s => s.name === "BNSF")?.debt;
      const energy = parts.segments.find(s => s.name === "Berkshire Hathaway Energy")?.debt;
      const group = "us-gaap:DebtAndCapitalLeaseObligations [ProductOrServiceAxis = RailroadUtilitiesAndEnergyMember]";
      const subsidiary = "us-gaap:DebtAndCapitalLeaseObligations [ConsolidatedEntitiesAxis = SubsidiariesMember, ProductOrServiceAxis = RailroadUtilitiesAndEnergyMember, LegalEntityAxis = ";
      const bnsf = subsidiary + "BurlingtonNorthernSantaFeLLCAndSubsidiariesMember]";
      if (rail && energy && fact(rail, "filing", subsidiary + "BurlingtonNorthernSantaFeAndSubsidiariesMember] + " + bnsf)
        && fact(energy, "filing", group + " − " + bnsf)
        && b.sharesOutstanding?.source.kind === "reported" && b.sharesOutstanding.source.filing === anchor.filing
        && b.sharesOutstanding.source.tag.includes("CommonClassAMember] × 1,500 + ")) {
        return evidence({ debtUSD: debt.value + rail.value + energy.value,
          convention: "Notes payable and other borrowings in Insurance and Other, BNSF and Energy over Class B equivalents." });
      }
    }
  }

  // Before weekly collection stored full schedules, only the reviewed
  // Dec 11 extracts were available. Their hashes cover normalized text.
  // Never substitute that history for missing facts on a new accession.
  const old = legacy[ticker as keyof typeof legacy];
  const raw = "fundingSchedule" in f.ltm ? f.ltm.fundingSchedule :
    old?.filed===filing.filed && old.form===filing.form ? old.schedule : null;
  if (ticker==="RDDT" && (!fact(b.accountsPayable,"us-gaap","AccountsPayableCurrent") ||
    !fact(b.totalCurrentLiabilities,"us-gaap","LiabilitiesCurrent"))) return null;
  const result = deriveFunding(f,raw,filing.accession);
  if (!result) return null;
  const {document,...funding}=result;
  return evidence(funding,document);
}
