import { filingUrl, type FilingRef, type SourcedValue } from "../../src/data/model";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { isMarketDate } from "./marketData";

interface Funding {
  debtUSD: number;
  /** Only when the quoted share count alone omits exchangeable operating-company interests. */
  economicUnits?: number;
  convention: string;
}

interface ReviewedFiling extends Funding, FilingRef {
  cik: string;
  period: string;
  document: string;
  assets: number;
  liabilities: number;
}

// Whole USD, from each filing's consolidated balance sheet unless a note is named.
// For financial businesses use funded borrowings, excluding customer deposits, policy
// reserves, securities lending and repo balances. Operating leases are excluded.
// Never roll a transcription to another filing. A new accession needs fresh facts.
const reviewed: Record<string, ReviewedFiling> = {
  AIZ: {
    cik: "0001267238", period: "2026-09-30", form: "10-Q", filed: "2026-11-05",
    accession: "0001267238-26-000046", document: "aiz-20260930.htm",
    assets: 36_493_500_000, liabilities: 30_501_600_000,
    debtUSD: 2_208_700_000, convention: "Debt (UnsecuredDebt), excluding reinsurance obligations.",
  },
  EG: {
    cik: "0001095073", period: "2026-09-30", form: "10-Q", filed: "2026-10-30",
    accession: "0001095073-26-000043", document: "eg-20260930.htm",
    assets: 62_052_000_000, liabilities: 47_800_000_000,
    debtUSD: 2_353_000_000 + 218_000_000 + 1_019_000_000,
    convention: "Senior notes + long-term notes + FHLB borrowings. Excludes accrued interest and policy liabilities.",
  },
  IBKR: {
    cik: "0001381197", period: "2026-09-30", form: "10-Q", filed: "2026-11-05",
    accession: "0001381197-26-000163", document: "ibkr-20260930.htm",
    assets: 243_235_000_000, liabilities: 219_984_000_000,
    debtUSD: 18_000_000, economicUnits: 453_172_548 + 1_248_237_849,
    convention: "Short-term borrowings, excluding brokerage balances. Note 4, all IBG LLC interests at the Class A price.",
  },
  NTRS: {
    cik: "0000073124", period: "2026-09-30", form: "10-Q", filed: "2026-10-29",
    accession: "0000073124-26-000066", document: "ntrs-20260930.htm",
    assets: 167_270_300_000, liabilities: 153_907_400_000,
    debtUSD: 8_685_600_000 + 3_288_400_000 + 2_026_400_000,
    convention: "Other borrowings + senior notes + long-term debt. Deposits, federal funds and repos are operating funding.",
  },
  RDDT: {
    cik: "0001713445", period: "2026-09-30", form: "10-Q", filed: "2026-10-30",
    accession: "0001713445-26-000116", document: "rddt-20260930.htm",
    assets: 3_962_029_000, liabilities: 380_321_000,
    debtUSD: 500_000_000 - 494_300_000 - 5_700_000,
    convention: "Revolving Credit Facility commitment less available credit and standby letters. No other funded debt line.",
  },
  RJF: {
    cik: "0000720005", period: "2026-09-30", form: "10-K", filed: "2026-11-24",
    accession: "0000720005-26-000086", document: "rjf-20260930.htm",
    assets: 94_430_000_000, liabilities: 81_226_000_000,
    debtUSD: 760_000_000 + 3_522_000_000,
    convention: "Other borrowings + senior notes payable. Excludes deposits and brokerage balances.",
  },
  WRB: {
    cik: "0000011544", period: "2026-09-30", form: "10-Q", filed: "2026-11-02",
    accession: "0000011544-26-000048", document: "wrb-20260930.htm",
    assets: 45_675_961_000, liabilities: 36_055_288_000,
    debtUSD: 1_011_066_000 + 1_827_874_000,
    convention: "Subordinated debentures + senior notes and other debt, excluding policy reserves.",
  },
};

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
        convention: "Total KKR & KFN Notes, as tagged in the debt schedule (September 2026 principal). Excludes fund and insurance financing." });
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

  const row = reviewed[ticker];
  if (!row || row.cik !== cik || row.period !== b.date || row.accession !== filing.accession
    || row.filed !== filing.filed || row.form !== filing.form
    || row.assets !== b.totalAssets?.value || row.liabilities !== b.totalLiabilities?.value) return null;
  if (ticker === "RDDT") {
    // Reconcile the complete liability side to payables, leases, accrued and other balances.
    if (!fact(b.accountsPayable, "us-gaap", "AccountsPayableCurrent") || b.accountsPayable?.value !== 110_246_000
      || !fact(b.totalCurrentLiabilities, "us-gaap", "LiabilitiesCurrent")
      || b.totalCurrentLiabilities?.value !== b.accountsPayable.value + 8_364_000 + 238_598_000
      || b.totalCurrentLiabilities.value + 23_045_000 + 68_000 !== row.liabilities) return null;
  }
  return evidence({ debtUSD: row.debtUSD, convention: row.convention,
    ...(row.economicUnits && { economicUnits: row.economicUnits }) }, row.document);
}
