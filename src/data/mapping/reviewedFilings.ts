// Targeted reconciliations to the face of the filing or its notes. Amounts in the
// tables are USD millions unless noted, with share counts in millions. Require
// the exact SEC registrant, accession and period. Never roll a balance forward.
import type { CompanyFinancials, SourcedBalanceSheet, SourcedValue } from "../model";

const M = 1e6;
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });
const accessionFor = (company: CompanyFinancials, accession: string): number =>
  company.filings.findIndex(f => f.accession === accession && f.filed <= company.source.retrievedAt.slice(0, 10));

// Consolidated balance sheets. URI reports rental equipment and other PP&E
// separately. DUK files jointly with utilities, so use only Duke Energy Corp.
type Equipment = Record<string, [accession: string, property: number, rental?: number]>;
const rentals: Equipment = {
  "2021-12-31": ["0001067701-22-000008", 612, 10560],
  "2022-12-31": ["0001067701-23-000010", 839, 13277],
  "2023-12-31": ["0001067701-24-000007", 903, 14001],
  "2024-12-31": ["0001067701-25-000008", 1034, 14931],
  "2025-03-31": ["0001067701-25-000017", 1046, 14885],
  "2025-06-30": ["0001628280-25-035756", 1062, 15763],
  "2025-09-30": ["0001067701-25-000039", 1075, 16405],
  "2025-12-31": ["0001067701-26-000007", 1134, 16069],
  "2026-03-31": ["0001067701-26-000016", 1126, 16164],
  "2026-06-30": ["0001067701-26-000026", 1134, 17350],
  "2026-09-30": ["0001067701-26-000034", 1154, 18363],
};
const duke: Equipment = {
  "2025-03-31": ["0001326160-25-000150", 124874],
  "2025-06-30": ["0001326160-25-000168", 126648],
  "2025-09-30": ["0001326160-25-000192", 126695],
  "2026-03-31": ["0001326160-26-000026", 132273],
  "2026-06-30": ["0001326160-26-000040", 135236],
  "2026-09-30": ["0001326160-26-000051", 137753],
};

function equipment(company: CompanyFinancials, b: SourcedBalanceSheet, data: Equipment) {
  const row = data[b.date];
  if (!row || b.propertyPlantEquipmentNet || accessionFor(company, row[0]) < 0) return;
  const [accession, property, rental] = row;
  const value = (property + (rental ?? 0)) * M;
  if (!b.otherNonCurrentAssets || b.otherNonCurrentAssets.value < value) return;
  const formula = rental ? `Rental equipment, net ($${rental}m) + property and equipment, net ($${property}m)` : "Duke Energy Corporation net property, plant and equipment";
  b.propertyPlantEquipmentNet = derived(value, `${formula} on the consolidated balance sheet at ${b.date} (${accession})`);
  b.otherNonCurrentAssets = derived(b.otherNonCurrentAssets.value - value, "Residual noncurrent assets after reclassifying net PP&E from other assets");
}

// The reported equity-method line includes advances to joint ventures. It is
// a memo within other assets. Affiliate income is below operating income.
const airProducts: Record<string, [string, number]> = {
  "2022-09-30": ["0000002969-22-000054", 3353.8],
  "2023-09-30": ["0000002969-23-000047", 4617.8],
  "2024-09-30": ["0000002969-24-000056", 4792.5],
  "2024-12-31": ["0000002969-25-000013", 4772.1],
  "2025-03-31": ["0000002969-25-000027", 5128.7],
  "2025-06-30": ["0000002969-25-000044", 5227.8],
  "2025-09-30": ["0000002969-25-000055", 5366.1],
  "2025-12-31": ["0000002969-26-000008", 5440.1],
  "2026-03-31": ["0000002969-26-000020", 5409.3],
  "2026-06-30": ["0000002969-26-000036", 5577.4],
  "2026-09-30": ["0000002969-26-000050", 5714],
};

function tag(filing: number, end: string, name: string, millions: number, taxonomy = "us-gaap"): SourcedValue {
  return { value: Math.round(millions * M), source: { kind: "reported", taxonomy, tag: name, filing, end } };
}

function affiliates(company: CompanyFinancials, b: SourcedBalanceSheet) {
  const row = airProducts[b.date];
  if (!row) return;
  const filing = accessionFor(company, row[0]);
  if (filing < 0) return;
  if (!b.equityMethodInvestments && !b.longTermInvestments) {
    b.equityMethodInvestments = tag(filing, b.date, "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures", row[1]);
  }
  if (b.date === "2026-09-30" && b.minorityInterest?.value === 2870 * M) {
    b.developmentMinorityInterest = derived(2004 * M, "NGHC balance sheet, noncontrolling interests, Air Products 2026 10-K p. 82 (0000002969-26-000050)");
  }
}

function supermicro(company: CompanyFinancials, b: SourcedBalanceSheet) {
  const accession = "0001375365-26-000027";
  const filing = accessionFor(company, accession);
  if (filing < 0 || b.date !== "2026-09-30") return;
  // Here us-gaap:DebtLongtermAndShorttermCombinedAmount is $3,977.071m
  // of loans only. The $4,668.946m convertible notes are a separate row.
  if (b.longTermDebt?.value === 4_668_946_000 && !b.shortTermDebt && b.totalDebt?.value === b.longTermDebt.value &&
    b.otherCurrentLiabilities && b.otherNonCurrentLiabilities && b.cashAndCashEquivalents) {
    b.shortTermDebt = tag(filing, b.date, "LineOfCreditAndTermLoansCurrentMaturities", 1962.690, "smci");
    const noncurrentLoans = 2_014_381_000;
    b.longTermDebt = derived(b.longTermDebt.value + noncurrentLoans,
      `ConvertibleLongTermNotesPayable ($4,668.946m) + smci:LineOfCreditAndTermLoansNoncurrentMaturities ($2,014.381m), ${accession}`);
    b.totalDebt = derived(b.longTermDebt.value + b.shortTermDebt.value, "Current loans + noncurrent loans + convertible notes");
    b.netDebt = derived(b.totalDebt.value - b.cashAndCashEquivalents.value, "Total debt − cash and cash equivalents");
    b.otherCurrentLiabilities = derived(b.otherCurrentLiabilities.value - b.shortTermDebt.value, "Residual current liabilities after reclassifying current loans");
    b.otherNonCurrentLiabilities = derived(b.otherNonCurrentLiabilities.value - noncurrentLoans, "Residual noncurrent liabilities after reclassifying noncurrent loans");
  }
  if (!b.preferredStock && !b.temporaryEquity) {
    b.preferredStock = tag(filing, b.date, "PreferredStockIncludingAdditionalPaidInCapital", 4226.258);
  }
}

function nvidia(company: CompanyFinancials, b: SourcedBalanceSheet) {
  if (company.identity.ticker !== "NVDA" || b.date !== "2026-10-25" || b.nonMarketableSecurities ||
      b.longTermInvestments || b.equityMethodInvestments) return;
  const filing = accessionFor(company, "0001045810-26-000101");
  const assets = b.totalAssets;
  if (filing < 0 || company.filings[filing]?.form !== "10-Q" || company.filings[filing]?.filed !== "2026-12-09" ||
      assets?.value !== 372188 * M || assets.source.kind !== "reported" || assets.source.filing !== filing ||
      assets.source.end !== b.date || b.otherNonCurrentAssets?.value !== (6383 + 11383 + 65528 + 17166) * M) return;
  // Consolidated balance sheet, context c-10, fact f-138, USD scale 6.
  // Memo within noncurrent assets, separate from both current securities lines.
  b.nonMarketableSecurities = tag(filing, b.date, "NonMarketableSecurities", 65528, "nvda");
}

function ciena(company: CompanyFinancials, b: SourcedBalanceSheet) {
  const filing = accessionFor(company, "0001628280-26-078523");
  if (filing < 0 || b.date !== "2026-10-31" || company.filings[filing].form !== "10-K" ||
      b.sharesOutstanding?.source.kind !== "reported" || b.sharesOutstanding.source.filing !== filing ||
      b.sharesOutstanding.source.tag !== "EntityCommonStockSharesOutstanding" || b.sharesOutstanding.source.end !== "2026-12-04" ||
      b.sharesOutstanding.value !== 141_751_120 || b.unvestedShareAwards || b.unrecognizedAwardCost) return;
  // Note 23 includes the 0.2m performance units in the 4.044m RSU balance.
  // Keep the later cover count, which reflects repurchases through December 4.
  b.unvestedShareAwards = tag(filing, b.date,
    "us-gaap:ShareBasedCompensationArrangementByShareBasedPaymentAwardEquityInstrumentsOtherThanOptionsNonvestedNumber [AwardTypeAxis = RestrictedStockUnitsRSUMember]",
    4.044, "filing");
  b.unrecognizedAwardCost = tag(filing, b.date, "EmployeeServiceShareBasedCompensationNonvestedAwardsTotalCompensationCostNotYetRecognized", 358.9);
}

function reddit(company: CompanyFinancials, b: SourcedBalanceSheet) {
  // Revolving Credit Facility note and consolidated liability captions, USD
  // thousands. Standby letters consume availability but are not funded debt.
  const annual = b.date === "2025-12-31";
  if ((!annual && b.date !== "2026-09-30") || b.totalDebt || b.shortTermDebt || b.longTermDebt || b.netDebt) return;
  const accession = annual ? "0001713445-26-000022" : "0001713445-26-000116";
  const filing = accessionFor(company, accession);
  if (filing < 0 || company.filings[filing].form !== (annual ? "10-K" : "10-Q")) return;
  const [assets, payable, lease, accrued, longLease, other, available, letters] = annual
    ? [3239173, 62929, 7023, 201331, 16191, 22661, 494700, 5300]
    : [3962029, 110246, 8364, 238598, 23045, 68, 494300, 5700];
  const current = payable + lease + accrued;
  const matches = (line: SourcedValue | null | undefined, name: string, amount: number) =>
    line?.source.kind === "reported" && line.source.taxonomy === "us-gaap" && line.source.tag === name &&
    line.source.end === b.date && line.value === amount * 1000 &&
    (line.source.filing === filing || annual && company.filings[line.source.filing]?.accession === "0001713445-26-000116");
  if (!matches(b.totalAssets, "Assets", assets) || !matches(b.accountsPayable, "AccountsPayableCurrent", payable) ||
      !matches(b.totalCurrentLiabilities, "LiabilitiesCurrent", current) ||
      !matches(b.totalLiabilities, "Liabilities", current + longLease + other) || !b.cashAndCashEquivalents) return;
  const debt = (500000 - available - letters) * 1000;
  b.totalDebt = derived(debt, `Revolver commitment $500m − $${available / 1000}m available − $${letters / 1000}m standby letters. No other funded debt on the balance sheet (${accession}).`);
  b.netDebt = derived(debt - b.cashAndCashEquivalents.value, "Total debt − cash and cash equivalents");
  if (annual) company.warnings = company.warnings.filter(w =>
    !(w.code === "line-missing" && w.period === "FY2025" && w.line === "totalDebt"));
}

function amazon(company: CompanyFinancials, b: SourcedBalanceSheet) {
  const accession = "0001018724-26-000040";
  const filing = accessionFor(company, accession);
  if (filing < 0 || b.date !== "2026-09-30") return;
  // Same-date common count and awards. The cover-page common count is
  // three weeks later and could already include October vesting.
  if (b.sharesOutstanding?.value === 10_813_138_306) b.sharesOutstanding = tag(filing, b.date, "CommonStockSharesOutstanding", 10811);
  if (b.sharesOutstanding?.value === 10811 * M) {
    b.unvestedShareAwards ??= derived(223.3 * M, `Scheduled vesting, restricted stock units outstanding at ${b.date}, stock-based compensation note (${accession})`);
    b.unrecognizedAwardCost = tag(filing, b.date, "EmployeeServiceShareBasedCompensationNonvestedAwardsTotalCompensationCostNotYetRecognized", 22300);
  }
  // Memo amounts within Other assets. Do not add to current securities,
  // equity-method holdings or cash. The remeasurement and note gain are
  // different items (income statement and accumulated OCI respectively).
  if (!b.longTermInvestments && b.equityMethodInvestments?.value === 395 * M) {
    b.privateCompanyEquity = tag(filing, b.date, "EquitySecuritiesWithoutReadilyDeterminableFairValueAmount", 143700);
    b.privateConvertibleNotes = tag(filing, b.date, "AvailableForSaleSecuritiesDebtSecurities", 146200);
    b.privateNoteGain = derived(140300 * M, `Note 2, Anthropic convertible notes, unrealized gain at ${b.date} (${accession})`);
    b.privateEquityGainYtd = derived(62900 * M, `Upward adjustments on equity investments in private companies for nine months ended ${b.date} (${accession})`);
  }
}

// Airbnb's cash flow statement aggregates PP&E purchases. The MD&A "Free
// Cash Flow" reconciliation discloses them. Purchases below are outflows.
type Purchase = [millions: number, ...accessions: string[]];
const annualPurchases: Record<string, Purchase> = {
  "2021-12-31": [25.322, "0001559720-22-000006"],
  "2022-12-31": [25, "0001559720-23-000003"],
  "2023-12-31": [47, "0001559720-24-000006"],
  "2024-12-31": [34, "0001559720-25-000010"],
  "2025-12-31": [33, "0001559720-26-000004"],
};
const quarterPurchases: Record<string, Purchase> = {
  "2024-12-31": [34 - 26, "0001559720-25-000010", "0001559720-24-000032"],
  "2025-03-31": [8, "0001559720-25-000017"],
  "2025-06-30": [13, "0001559720-25-000025"],
  "2025-09-30": [7, "0001559720-25-000030"],
  "2025-12-31": [33 - 28, "0001559720-26-000004", "0001559720-25-000030"],
  "2026-03-31": [4, "0001559720-26-000014"],
  "2026-06-30": [17, "0001559720-26-000027"],
  "2026-09-30": [82, "0001559720-26-000032"],
};

function airbnb(company: CompanyFinancials) {
  const statements = [...company.annual.cashFlowStatements, ...company.quarterly.cashFlowStatements];
  if (company.ltm.cashFlowStatement) statements.push(company.ltm.cashFlowStatement);
  let changed = false;
  for (const c of statements) {
    const existing = c.capitalExpenditure;
    if (existing && (existing.value !== 0 || existing.source.kind !== "derived" || !existing.source.formula.startsWith("No purchase"))) continue;
    const ltm = c.period === "LTM" && c.date === "2026-09-30";
    const row: Purchase | undefined = ltm ? [33 + 103 - 28, "0001559720-26-000004", "0001559720-26-000032"]
      : c.period === "FY" || c.period === "LTM" ? annualPurchases[c.date] : quarterPurchases[c.date];
    if (!row || !row.slice(1).every(a => accessionFor(company, String(a)) >= 0)) {
      // No verified disclosure for a new period. Absence of a separate
      // cash flow line does not establish zero capex.
      if (existing) {
        c.capitalExpenditure = null;
        c.freeCashFlow = null;
        changed = true;
      }
      continue;
    }
    const [amount, ...accessions] = row;
    const formula = ltm ? "FY2025 $33m + 9M2026 $103m − 9M2025 $28m" : c.period === "Q4" ? "Full year less nine months" : c.period;
    const outflow = -Math.round(amount * M);
    c.capitalExpenditure = derived(outflow, `Airbnb MD&A free cash flow reconciliation, purchases of property and equipment, ${formula} to ${c.date} (${accessions.join(", ")}), outflow`);
    c.freeCashFlow = c.operatingCashFlow ? derived(c.operatingCashFlow.value + outflow, "Operating cash flow + capital expenditure") : null;
    if (c.otherInvestingActivities?.source.kind === "derived") {
      c.otherInvestingActivities = derived(c.otherInvestingActivities.value - outflow, "Other investing activities excluding PP&E purchases reclassified from this line");
    }
    changed = true;
  }
  if (!changed) return;
  company.warnings = company.warnings.filter(w => w.code !== "no-capital-expenditure-line" && w.code !== "reviewed-capex");
  const missing = statements.some(c => !c.capitalExpenditure);
  company.warnings.push({
    code: "reviewed-capex", line: "capitalExpenditure", severity: missing ? "warning" : "info",
    message: "Airbnb discloses purchases of property and equipment separately in its MD&A free cash flow reconciliation." +
      (missing ? " Capital expenditure and free cash flow are unavailable for periods without a verified disclosure." : ""),
  });
}

/** Apply once when the SEC provider finishes, also used to migrate saved SEC statements. Idempotent. */
export function reconcileReviewedFilings(company: CompanyFinancials): CompanyFinancials {
  if (company.source.provider !== "sec-edgar" || company.currency !== "USD" || company.report) return company;
  const cik = Number(company.identity.cik);
  if (cik === 1559720) airbnb(company);
  else if ([936395, 1713445, 1067701, 1326160, 2969, 1375365, 1018724, 1045810].includes(cik)) {
    const sheets = [...company.annual.balanceSheets, ...company.quarterly.balanceSheets];
    if (company.ltm.balanceSheet) sheets.push(company.ltm.balanceSheet);
    for (const b of sheets) {
      if (cik === 936395 && company.identity.ticker === "CIEN") ciena(company, b);
      if (cik === 1713445 && company.identity.ticker === "RDDT") reddit(company, b);
      if (cik === 1067701) equipment(company, b, rentals);
      if (cik === 1326160) equipment(company, b, duke);
      if (cik === 2969) affiliates(company, b);
      if (cik === 1375365) supermicro(company, b);
      if (cik === 1018724) amazon(company, b);
      if (cik === 1045810) nvidia(company, b);
    }
  }
  return company;
}
