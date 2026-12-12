// =============================================================================
// FILING SUPPLEMENTS: PER-COMPANY RULES, KEPT AS DATA
// The SEC's company facts leave out every fact with a dimension (share class,
// product, segment) and every company-specific (extension) tag. For the
// companies below, a statement line is read instead from the filings' own XBRL
// instances (providers/edgar/instance.ts). Each rule names the concepts and
// dimensions it reads, how they combine, whether it fills a missing line or
// replaces a known-wrong one, and why, citing a filing that shows it.
//
// Applied in the EDGAR provider after the company facts are read
// (applySupplements.ts), so the mapping, checks and derivations run on the
// result. A replace rule never overrides a figure that already matches.
// =============================================================================

import { SECTOR_SUPPLEMENTS } from "./sectorSupplements";

/** The statement lines a rule can supply (see TARGETS in applySupplements.ts for the tag each is filed under). */
export type SupplementLine =
  | "revenue"
  | "operatingIncome"
  | "acquiredResearchAndDevelopment"
  // The asset write-downs inside the restructuring charges; the second, those the impairment line also carries.
  | "restructuringWriteDowns"
  | "restructuringWriteDownsInImpairment"
  | "netIncome"
  | "eps"
  | "epsDiluted"
  | "weightedAverageSharesOut"
  | "weightedAverageSharesOutDiluted"
  | "depreciationAndAmortization"
  | "capitalExpenditure"
  | "cashAndCashEquivalents"
  | "shortTermInvestments"
  | "totalAssets"
  | "operatingCashFlow"
  | "shortTermDebt"
  | "longTermDebt"
  | "fxEffectOnCash"
  | "netChangeInCash"
  // Financing lines, filed as the filing states them (payments positive; the mapping turns outflows negative).
  | "debtIssued"
  | "debtRepayment"
  | "commonStockRepurchased"
  | "dividendsPaid"
  | "sharesOutstanding"
  // A sector line (data/sector): filed under its own tag, `DeepValueSector_<name>`, which the kind's mapping reads first.
  | `sector:${string}`;

/** One concept to read, with the dimensions it must carry (exactly these, no others; none when omitted). */
export interface ConceptRead {
  /**
   * prefix:name, e.g. "us-gaap:EarningsPerShareDiluted" or "f:DebtPayableWithinOneYear"; or several, tried in order
   * for each period, where filings name the same line differently (a quarterly report's tag, a changed prefix).
   */
  concept: string | string[];
  /** Axis → member, each prefix:name. */
  dimensions?: Record<string, string>;
  /**
   * Dimensions a filing may also put on the same fact without changing what it measures (some years add
   * srt:ConsolidationItemsAxis = OperatingSegmentsMember to a segment's balance sheet).
   */
  mayAlsoCarry?: Record<string, string>;
  /** -1 to subtract the part. */
  sign?: -1;
  /** For "sum": a part some periods do not report, counted as 0 there. */
  optional?: true;
}

export interface SupplementRule {
  ticker: string;
  line: SupplementLine;
  read: ConceptRead[];
  /**
   * "one": a single concept; "sum": the parts added; "first": the first part with a value; "none": the line is
   * absent, so 0, shown by a total (the first part) that its other lines (the rest) add up to in full.
   */
  combine: "one" | "sum" | "first" | "none";
  /** "fill": only where the line is missing; "replace": where the company facts' figure is known to be wrong. */
  mode: "fill" | "replace";
  /** What the figure is, in a few words; shown with the value's source. */
  label: string;
  /** Why the rule exists, citing the filing (form, date, accession) that shows it. */
  why: string;
  /**
   * Read from another registrant's filings instead of the company's own: by default the parent whose segment stands
   * in for a spun-off company's years before the spin (see SEGMENT_PREDECESSORS); with relation "subsidiary", a
   * business the company owns, consolidated or not, that files its own reports (Athene Holding for Apollo).
   */
  from?: { cik: string; name: string; relation?: "subsidiary" };
  /** Only periods ending on or before this date (a spin-off's history before it reported on its own). */
  through?: string;
  /** Read annual reports only (a parent whose quarters end on other days than the company's). */
  annualOnly?: true;
  /** For a sector line: the unit its facts carry in the filing ("USD" unless given; "pure" for a ratio). */
  unit?: "USD" | "shares" | "USD/shares" | "pure";
}

const CLASS = "us-gaap:StatementClassOfStockAxis";
const SEGMENT = "us-gaap:StatementBusinessSegmentsAxis";
const ENTITY = "srt:ConsolidatedEntitiesAxis";
const LEGAL_ENTITY = "dei:LegalEntityAxis";
const PRODUCT = "srt:ProductOrServiceAxis";
/** The type of cost a restructuring charge is split by (severance, asset impairments, exit costs). */
const COST_TYPE = "us-gaap:RestructuringCostAndReserveAxis";
/** Segment facts some filings also mark as the operating segments' (rather than eliminations or corporate). */
const OPERATING_SEGMENTS = { "srt:ConsolidationItemsAxis": "us-gaap:OperatingSegmentsMember" };

/** Earnings per share and share counts of one share class, the class the shares quoted are. */
function shareClass(ticker: string, member: string, label: string, why: string, lines: SupplementLine[] = ["epsDiluted", "weightedAverageSharesOutDiluted", "eps"]): SupplementRule[] {
  const concept: Record<string, string> = {
    eps: "us-gaap:EarningsPerShareBasic",
    epsDiluted: "us-gaap:EarningsPerShareDiluted",
    weightedAverageSharesOut: "us-gaap:WeightedAverageNumberOfSharesOutstandingBasic",
    weightedAverageSharesOutDiluted: "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding",
  };
  return lines.map((line) => ({
    ticker,
    line,
    read: [{ concept: concept[line]!, dimensions: { [CLASS]: member } }],
    combine: "one",
    mode: "fill",
    label,
    why,
  }));
}

/** Debt due within a year and after it, read for one segment or group of the company. */
function debt(ticker: string, short: ConceptRead[], long: ConceptRead[], label: string, why: string, combine: SupplementRule["combine"] = "first"): SupplementRule[] {
  return [
    { ticker, line: "shortTermDebt", read: short, combine, mode: "replace", label: `${label}, due within a year`, why },
    { ticker, line: "longTermDebt", read: long, combine, mode: "replace", label: `${label}, due after a year`, why },
  ];
}

/** Cash, and marketable securities where the company holds them, read for the same business as its debt. */
function cash(ticker: string, reads: { cash: ConceptRead[]; securities?: ConceptRead[] }, label: string, why: string): SupplementRule[] {
  return [
    { ticker, line: "cashAndCashEquivalents", read: reads.cash, combine: "first", mode: "replace", label: `${label}: cash and cash equivalents`, why },
    ...(reads.securities
      ? [{ ticker, line: "shortTermInvestments" as const, read: reads.securities, combine: "first" as const, mode: "replace" as const, label: `${label}: marketable securities`, why }]
      : []),
  ];
}

const FINANCE_ARM =
  "the finance arm's borrowings fund its loans and leases, and its interest is already inside operating costs, so, as a banker would, only the industrial business's debt is counted in net debt";

export const SUPPLEMENTS: SupplementRule[] = [
  // ── Share classes ──────────────────────────────────────────────────────────
  ...shareClass(
    "V",
    "us-gaap:CommonClassAMember",
    "Class A common stock, as-converted",
    "Visa tags its earnings per share and diluted share counts only by class of stock. Class A is the listed class, and its diluted count is on an as-converted basis (classes B and C and the preferred converted into class A): 10-K filed 2026-11-05 (0001403161-26-000134), diluted EPS 12.32 on 1,907m shares, net income 23,504m.",
  ),
  ...shareClass(
    "HSY",
    "us-gaap:CommonStockMember",
    "Common stock (the listed class; diluted assumes Class B converts)",
    "Hershey tags its earnings per share and share counts only by class (Common Stock, Class B). The diluted Common Stock count assumes every Class B share converts: 10-K filed 2026-02-17 (0001628280-26-008586), diluted EPS 4.34 on 203.4m shares, net income 883.3m.",
  ),
  ...shareClass(
    "STZ",
    "us-gaap:CommonClassAMember",
    "Class A common stock",
    "Constellation Brands tags its earnings per share and share counts only by class; Class A is the only class outstanding since its 2022 reclassification: 10-K filed 2026-04-22 (0000016918-26-000011), diluted EPS 9.61 on 175.6m shares, net income 1,686.7m.",
  ),
  ...shareClass(
    "BKR",
    "us-gaap:CommonClassAMember",
    "Class A common stock",
    "Baker Hughes tags its earnings per share and share counts only by class; Class A is the only class outstanding: 10-K filed 2026-02-05 (0001701605-26-000007), diluted EPS 2.60 on 994m shares, net income 2,588m.",
  ),

  ...shareClass(
    "ERIE",
    "us-gaap:CommonClassAMember",
    "Class A common stock (the listed class; diluted assumes Class B converts)",
    "Erie Indemnity tags its earnings per share and share counts only by class. Class A is listed; each Class B share converts into 2,400 Class A shares, and the diluted Class A count assumes they do: 10-K filed 2026-02-23 (0001628280-26-010666), diluted EPS 10.69 on 52.3m Class A shares (2,542 Class B shares).",
  ),

  // ── Revenue by product ─────────────────────────────────────────────────────
  {
    ticker: "APA",
    line: "revenue",
    // The parent member only: its children (production revenues, purchased oil and gas sales) and the
    // segment-by-product facts below them would count the same revenue again.
    read: [{ concept: "us-gaap:Revenues", dimensions: { [PRODUCT]: "us-gaap:OilAndGasMember" } }],
    combine: "one",
    mode: "fill",
    label: "Oil and gas revenues (production revenues + purchased oil and gas sales)",
    why: "APA tags its revenues only by product (srt:ProductOrServiceAxis), so the SEC's data has no total. The statement's total oil and gas revenues is the parent member, OilAndGasMember: 10-K filed 2026-02-26 (0001841666-26-000015), 7,229m production revenues + 1,691m purchased oil and gas sales = 8,920m. Other revenues (derivative results, divestiture gains) are not revenue from customers and are left out.",
  },

  // Convertible notes and loans are separate liabilities on the same balance sheet.
  ...debt(
    "SMCI",
    [{ concept: ["smci:LineOfCreditAndTermLoansCurrentMaturities", "smci:ShortTermDebtAndLongTermDebtCurrentMaturities"] }],
    [{ concept: ["smci:LineOfCreditAndTermLoansNoncurrentMaturities", "smci:LongTermDebtExcludingConvertibleNotesAndCurrentMaturities"] }, { concept: "us-gaap:ConvertibleLongTermNotesPayable" }],
    "Bank loans and convertible notes",
    "Super Micro's September 2026 10-Q (0001375365-26-000027) reports $1,962.690m of current loans, $2,014.381m of noncurrent loans and $4,668.946m of convertible notes. The loan subtotal excludes the notes.",
    "sum",
  ),

  // ── Debt of the industrial business, without the finance arm's ─────────────
  ...debt(
    "F",
    [{ concept: "us-gaap:DebtCurrent", dimensions: { [SEGMENT]: "f:CompanyExcludingFordCreditMember" }, mayAlsoCarry: OPERATING_SEGMENTS }],
    [{ concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", dimensions: { [SEGMENT]: "f:CompanyExcludingFordCreditMember" }, mayAlsoCarry: OPERATING_SEGMENTS }],
    "Debt of the Company excluding Ford Credit",
    `Ford tags its debt only by segment (Company excluding Ford Credit, Ford Credit), so the SEC's data has none. ${FINANCE_ARM}: 10-K filed 2026-02-11 (0000037996-26-000015), Company excluding Ford Credit 5,550m within a year + 16,369m long-term = 21,919m (Ford Credit's 51,752m + 89,665m excluded).`,
  ),
  ...debt(
    "TXT",
    // The group is a consolidated-entity member until 2025 and a legal-entity member since.
    ["us-gaap:LongTermDebtCurrent", "us-gaap:LongTermDebtAndCapitalLeaseObligationsCurrent"].flatMap((concept): ConceptRead[] => [
      { concept, dimensions: { [ENTITY]: "txt:ManufacturingGroupMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      { concept, dimensions: { [LEGAL_ENTITY]: "txt:ManufacturingGroupMember" } },
    ]),
    ["us-gaap:LongTermDebtNoncurrent", "us-gaap:LongTermDebtAndCapitalLeaseObligations"].flatMap((concept): ConceptRead[] => [
      { concept, dimensions: { [ENTITY]: "txt:ManufacturingGroupMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      { concept, dimensions: { [LEGAL_ENTITY]: "txt:ManufacturingGroupMember" } },
    ]),
    "Debt of the Manufacturing group",
    `Textron tags its debt only by group (Manufacturing, Finance), so the SEC's data has none. ${FINANCE_ARM}: 10-K filed 2026-02-11 (0000217346-26-000006), Manufacturing group 5m current + 3,534m long-term = 3,539m (the Finance group's 339m excluded).`,
  ),
  {
    ticker: "NVR",
    line: "longTermDebt",
    read: [{ concept: "us-gaap:SeniorNotes", dimensions: { [SEGMENT]: "nvr:HomeBuildingSegmentMember" }, mayAlsoCarry: OPERATING_SEGMENTS }],
    combine: "one",
    mode: "replace",
    label: "Homebuilding senior notes (the balance sheet is unclassified)",
    why: `NVR tags its senior notes only by segment, so the SEC's data has no debt. Its mortgage banking arm funds the mortgages it originates for sale; ${FINANCE_ARM}. 10-K filed 2026-02-11 (0000906163-26-000018): Homebuilding senior notes 909.2m; Mortgage Banking shows no borrowings at the year end.`,
  },
  ...debt(
    "PCAR",
    [
      { concept: "us-gaap:Liabilities", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      { concept: "us-gaap:LiabilitiesCurrent", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      { concept: "us-gaap:OtherLiabilitiesNoncurrent", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      // Shown on its own line until 2024.
      { concept: "pcar:ResidualValueGuaranteesAndDeferredRevenuesNoncurrent", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS, optional: true },
    ],
    [
      { concept: "us-gaap:Liabilities", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      { concept: "us-gaap:LiabilitiesCurrent", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      { concept: "us-gaap:OtherLiabilitiesNoncurrent", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
      // Shown on its own line until 2024.
      { concept: "pcar:ResidualValueGuaranteesAndDeferredRevenuesNoncurrent", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS, optional: true },
    ],
    "Debt of Truck, Parts and Other: none (its liabilities are current liabilities and other liabilities only)",
    `PACCAR's balance sheet is split into Truck, Parts and Other and Financial Services, and only Financial Services borrows (commercial paper, bank loans and term notes). ${FINANCE_ARM}. 10-K filed 2026-02-18 (0001193125-26-057025): Truck, Parts and Other liabilities 7,890.9m = current 5,612.1m + other 2,278.8m, with no debt line; Financial Services' 4,989.5m + 10,646.8m excluded.`,
    "none",
  ),
  ...debt(
    "DE",
    [{ concept: "us-gaap:DebtCurrent" }, { concept: "us-gaap:SecuredDebt", optional: true }],
    [{ concept: "de:LongTermDebtAndFinanceLeasesNoncurrent" }],
    "Consolidated borrowings (equipment operations and financial services together)",
    "Deere's balance sheet and its XBRL do not separate equipment operations' borrowings from John Deere Financial's, so the consolidated figure is taken, with the finance arm's debt in it. Its long-term borrowings carry Deere's own tag, which the SEC's data leaves out: 10-K filed 2025-12-18 (0001104659-25-122321), short-term borrowings 13,796m + short-term securitization borrowings 6,596m + long-term borrowings 43,544m = 63,936m.",
    "sum",
  ),
  ...debt(
    "CAT",
    // Machinery, Energy & Transportation was renamed Machinery, Power & Energy in 2025; each segment's lines are read.
    [
      ...["cat:MachineryEnergyTransportationMember", "cat:MachineryPowerEnergyMember"].map((member): ConceptRead => ({ concept: "us-gaap:ShortTermBorrowings", dimensions: { [PRODUCT]: member }, optional: true })),
      { concept: "us-gaap:ShortTermBorrowings", dimensions: { [PRODUCT]: "cat:FinancialProductsMember" }, optional: true },
      ...["cat:MachineryEnergyTransportationMember", "cat:MachineryPowerEnergyMember"].map((member): ConceptRead => ({ concept: "us-gaap:LongTermDebtAndCapitalLeaseObligationsCurrent", dimensions: { [PRODUCT]: member }, optional: true })),
      { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligationsCurrent", dimensions: { [PRODUCT]: "cat:FinancialProductsMember" } },
    ],
    [
      ...["cat:MachineryEnergyTransportationMember", "cat:MachineryPowerEnergyMember"].map((member): ConceptRead => ({ concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", dimensions: { [PRODUCT]: member }, optional: true })),
      { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", dimensions: { [PRODUCT]: "cat:FinancialProductsMember" } },
    ],
    "Consolidated borrowings (Machinery, Power & Energy and Financial Products together)",
    "Caterpillar tags its current portion of long-term debt only by segment (srt:ProductOrServiceAxis), and in its 10-Qs all its debt, so the SEC's data has short-term borrowings and non-current debt at year ends and nothing at quarter ends. The consolidated figure is taken, with Financial Products' debt in it, as for Deere: 10-K filed 2026-02-13 (0000018230-26-000008), short-term borrowings 5,514m + long-term debt due within one year 35m + 7,085m + long-term debt due after one year 10,678m + 20,018m = 43,330m; 10-Q filed 2026-11-04 (0000018230-26-000057), 4,855m + 36m + 8,144m + 10,614m + 21,552m = 45,201m.",
    "sum",
  ),
  // ── Cash on the same basis as the debt: the industrial business's, without the finance arm's ──
  ...cash(
    "F",
    {
      cash: [{ concept: "us-gaap:CashAndCashEquivalentsFairValueDisclosure", dimensions: { [SEGMENT]: "f:CompanyExcludingFordCreditMember" }, mayAlsoCarry: OPERATING_SEGMENTS }],
      securities: [{ concept: "us-gaap:InvestmentsFairValueDisclosure", dimensions: { [SEGMENT]: "f:CompanyExcludingFordCreditMember" }, mayAlsoCarry: OPERATING_SEGMENTS }],
    },
    "Company excluding Ford Credit",
    "Ford's debt is read without Ford Credit's, so its cash and marketable securities are too, as Ford presents its liquidity. Its cash note (Note 9) tags them by segment: 10-K filed 2026-02-11 (0000037996-26-000015), Company excluding Ford Credit cash and cash equivalents 14,086m and marketable securities 14,347m (Ford Credit's 9,270m and 784m make up the consolidated 23,356m and 15,131m).",
  ),
  ...cash(
    "TXT",
    {
      cash: [
        { concept: "us-gaap:CashAndCashEquivalentsAtCarryingValue", dimensions: { [ENTITY]: "txt:ManufacturingGroupMember" }, mayAlsoCarry: OPERATING_SEGMENTS },
        { concept: "us-gaap:CashAndCashEquivalentsAtCarryingValue", dimensions: { [LEGAL_ENTITY]: "txt:ManufacturingGroupMember" } },
      ],
    },
    "Manufacturing group",
    "Textron's debt is read without the Finance group's, so its cash is too: 10-K filed 2026-02-11 (0000217346-26-000006), Manufacturing group cash and equivalents 1,940m (the Finance group's 85m left out).",
  ),
  ...cash(
    "PCAR",
    {
      cash: [{ concept: "us-gaap:CashAndCashEquivalentsAtCarryingValue", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS }],
      securities: [{ concept: "us-gaap:MarketableSecuritiesCurrent", dimensions: { [SEGMENT]: "pcar:TruckPartsAndOtherMember" }, mayAlsoCarry: OPERATING_SEGMENTS }],
    },
    "Truck, Parts and Other",
    "PACCAR's debt is read without Financial Services', so its cash is too: 10-K filed 2026-02-18 (0001193125-26-057025), Truck, Parts and Other cash and cash equivalents 6,046.0m and marketable securities 3,207.7m (Financial Services' cash of 261.9m left out).",
  ),
  ...cash(
    "NVR",
    { cash: [{ concept: "us-gaap:CashAndCashEquivalentsAtCarryingValue", dimensions: { [SEGMENT]: "nvr:HomeBuildingSegmentMember" }, mayAlsoCarry: OPERATING_SEGMENTS }] },
    "Homebuilding",
    "NVR's debt is read without mortgage banking's, so its cash is too: 10-K filed 2026-02-11 (0000906163-26-000018), Homebuilding cash and cash equivalents 1,883.8m (Mortgage Banking's 32.6m left out).",
  ),

  // ── Fee businesses: the company's own cash, without money it holds for clients or funds ──
  ...cash(
    "BEN",
    { cash: [{ concept: "us-gaap:CashAndCashEquivalentsAtCarryingValue", dimensions: { [LEGAL_ENTITY]: "ben:FranklinResourcesInc.Member" } }] },
    "Franklin Resources, without its consolidated investment products",
    "Franklin consolidates some of the funds it manages; their cash belongs to the funds' investors, not to Franklin's shareholders. Its balance sheet tags each by entity: 10-K filed 2026-11-09 (0000038777-26-000289), Franklin Resources cash and cash equivalents 3,227.8m; consolidated investment products' 1,162.1m left out (4,389.9m together).",
  ),
  ...cash(
    "AJG",
    { cash: [{ concept: "ajg:CashAndCashEquivalentsExcludingRestrictedCash" }] },
    "Cash and cash equivalents, without restricted cash",
    "Gallagher's company facts give only cash with restricted cash in it; its balance sheet shows its own cash on a line of its own, and fiduciary cash held for clients (7,596m at 2026-09-30) on another: 10-Q filed 2026-11-05 (0001628280-26-070650), cash and cash equivalents 935m, restricted cash 278m (1,213m together); 10-K filed 2026-02-17 (0001628280-26-008662), 1,155m.",
  ),
  {
    ticker: "BRO",
    line: "fxEffectOnCash",
    // The name changed in the 10-K filed 2026; earlier filings say "CashAndCashEquivalents".
    read: [
      {
        concept: [
          "bro:EffectOfForeignExchangeRateCashChangesInCashCashEquivalentsAndRestrictedCashInclusiveOfFiduciary",
          "bro:EffectOfForeignExchangeRateCashChangesInCashAndCashEquivalentsInclusiveOfFiduciary",
        ],
      },
    ],
    combine: "one",
    mode: "fill",
    label: "Effect of exchange rates on cash, including fiduciary cash",
    why: "Brown & Brown's cash flow statement reconciles cash including the fiduciary cash it holds for clients, and tags the currency effect on it with its own tag, which the SEC's data leaves out, so its cash flows seemed not to add up: 10-K filed 2026-02-12 (0001193125-26-046984), 1,450m operating − 7,914m investing + 7,713m financing + 64m exchange rates = 1,313m change in cash; 10-K filed 2025-02-13 (0000950170-25-019039), 2022's −131m under the tag's earlier name.",
  },
  {
    ticker: "CME",
    line: "shortTermDebt",
    read: [{ concept: "us-gaap:ShortTermBorrowings" }],
    combine: "one",
    mode: "replace",
    label: "Short-term debt",
    why: "CME tags 750m of its committed credit facility as LinesOfCreditCurrent, but nothing was drawn: its balance sheet shows short-term debt of 0: 10-K filed 2026-02-26 (0001156375-26-000009), ShortTermBorrowings 0.",
  },
  {
    ticker: "CME",
    line: "longTermDebt",
    read: [{ concept: "us-gaap:UnsecuredLongTermDebt" }],
    combine: "one",
    mode: "fill",
    label: "Long-term debt (senior notes)",
    why: "CME tags its long-term debt only as UnsecuredLongTermDebt, which the mapping does not read: 10-K filed 2026-02-26 (0001156375-26-000009), 3,422.3m of senior notes at 2025-12-31; 10-Q filed 2026-10-23, 3,425.1m at 2026-09-30.",
  },

  // ── Figures the company facts get wrong, settled by the filing's own XBRL ──
  // Depreciation and amortization: the cash flow statement's add-back, as for every company (lineItems.ts).
  ...[
    ["AMD", ["us-gaap:OtherDepreciationAndAmortization", ["us-gaap:AdjustmentForAmortization", "us-gaap:AmortizationOfIntangibleAssets"]], "Depreciation and amortization + amortization of acquisition-related intangibles", "10-K filed 2026-02-04 (0000002488-26-000018): depreciation and amortization 750m + amortization of acquisition-related intangibles 2,254m = 3,004m; the company facts' D&A tags give 2,821m"],
    ["CSCO", ["csco:DepreciationAmortizationAndOther"], "Depreciation, amortization and other (the cash flow add-back)", "10-K filed 2026-09-02 (0000858877-26-000132): the cash flow statement adds back depreciation, amortization and other of 2,540m under Cisco's own tag; the standard D&A tag (700m) is depreciation alone"],
    ["MRVL", ["us-gaap:OtherDepreciationAndAmortization", "us-gaap:AmortizationOfIntangibleAssets"], "Depreciation and amortization + amortization of acquired intangibles", "10-K filed 2026-03-11 (0001835632-26-000011): depreciation and amortization 348.6m + amortization of acquired intangible assets 942.0m = 1,290.6m"],
    ["D", ["d:DepreciationDepletionAndAmortizationIncludingNuclearFuel"], "Depreciation, depletion and amortization, including nuclear fuel (the cash flow add-back)", "10-K filed 2026-02-23 (0001193125-26-063120): the cash flow statement adds back 2,684m including nuclear fuel amortization, under Dominion's own tag; the income statement line (2,387m) leaves it out"],
    ["PCG", ["pcg:DepreciationAmortizationDecommissioning"], "Depreciation, amortization and decommissioning", "10-K filed 2026-02-12 (0001004980-26-000009): depreciation, amortization and decommissioning 4,634m, tagged only under PG&E's own name"],
    ["ISRG", ["isrg:DepreciationandGainLossonDispositionofPropertyPlantEquipment", "isrg:AmortizationOfIntangibleAssetsContractAcquisitionAndOtherAssets"], "Depreciation and loss on disposal of property + amortization of intangible and other assets", "10-K filed 2026-02-03 (0001035267-26-000010): 614.7m + 62.4m = 677.1m, both under Intuitive's own tags"],
    ["FDXF", ["us-gaap:DepreciationAndAmortization"], "Depreciation and amortization (the cash flow add-back)", "10-K filed 2026-08-05 (0001628280-26-053359): the cash flow statement adds back 449m; the income statement's 512m includes depreciation charged to FedEx Freight by FedEx before the spin-off, which is not its own assets' (the largest-tag rule picked it)"],
    ["GE", ["us-gaap:DepreciationAmortizationAndAccretionNet", "us-gaap:AmortizationOfIntangibleAssets"], "Depreciation and amortization of property + amortization of intangibles", "10-K filed 2026-01-29 (0000040545-26-000008): the cash flow statement adds back depreciation and amortization of property 863m and amortization of intangible assets 357m, 1,220m in all"],
    ["CVNA", ["cvna:DepreciationAndAmortizationExcludingDebtIssuanceCosts"], "Depreciation and amortization, excluding debt issuance costs", "10-K filed 2026-02-18 (0001690820-26-000009): depreciation and amortization 275m, tagged only under Carvana's own name"],
    ["F", ["us-gaap:Depreciation"], "Depreciation and tooling amortization (excluding Ford Credit's leased vehicles)", "10-K filed 2026-02-11 (0000037996-26-000015): the cash flow statement adds back depreciation and tooling amortization of 7,834m; the depreciation, depletion and amortization tag (15,974m) also includes 8,140m of depreciation on vehicles Ford Credit leases out, the finance arm's operating cost, whose debt is already left out"],
    ["AON", ["us-gaap:Depreciation", "aon:AmortizationAndImpairmentOfIntangibleAssets"], "Depreciation of fixed assets + amortization and impairment of intangible assets", "10-K filed 2026-02-13 (0001628280-26-008116): 188m + 778m = 966m, the intangibles line under Aon's own tag, so the company facts gave depreciation alone; the line includes any impairment of intangibles"],
    ["FISV", ["us-gaap:OtherDepreciationAndAmortization", ["fi:AmortizationOfAcquisitionRelatedIntangibleAssets", "fisv:AmortizationOfAcquisitionRelatedIntangibleAssets"]], "Depreciation and other amortization + amortization of acquisition-related intangibles", "10-K filed 2026-02-19 (0000798354-26-000009): 1,857m + 1,304m = 3,161m; the company facts' D&A tag gives 2,969m"],
  ].map(([ticker, concepts, label, cite]): SupplementRule => ({
    ticker: ticker as string,
    line: "depreciationAndAmortization",
    read: (concepts as (string | string[])[]).map((concept) => ({ concept })),
    combine: (concepts as (string | string[])[]).length > 1 ? "sum" : "one",
    mode: "replace",
    label: label as string,
    why: `${cite as string}.`,
  })),

  // Capital expenditure: every line of the cash flow statement that buys property and equipment.
  ...[
    ["D", [["d:PaymentsToAcquirePropertyPlantAndEquipmentIncludingNuclearFuel"]], "Plant construction and other property additions, including nuclear fuel", "10-K filed 2026-02-23 (0001193125-26-063120): plant construction and other property additions (including nuclear fuel) 12,641m, under Dominion's own tag"],
    ["DTE", [["dte:PlantAndEquipmentExpendituresUtility"], ["dte:PlantAndEquipmentExpendituresNonUtility"]], "Plant and equipment expenditures, utility + non-utility", "10-K filed 2026-02-17 (0000936340-26-000054): utility 4,343m + non-utility 86m = 4,429m, under DTE's own tags"],
    ["ZBH", [["us-gaap:PaymentsToAcquirePropertyPlantAndEquipment"], ["zbh:AdditionsToInstruments"]], "Additions to other property + additions to instruments", "10-K filed 2026-02-20 (0001193125-26-059853): additions to other property, plant and equipment 224.5m + additions to instruments 300.5m = 525.0m; instruments are property, plant and equipment too"],
    ["URI", [["uri:PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets"], ["uri:PaymentsToAcquirePropertySubjectToOrAvailableForOperatingLease"]], "Purchases of non-rental equipment + rental equipment", "10-K filed 2026-01-28 (0001067701-26-000007): non-rental equipment and intangibles 379m + rental equipment 4,149m = 4,528m, under United Rentals' own tags"],
    ["TKO", [["tko:PaymentsToAcquirePropertyPlantAndEquipmentAndOther"]], "Purchases of property, buildings and equipment and other assets", "10-K filed 2026-02-25 (0001193125-26-071651): 126.953m, under TKO's own tag"],
    ["CSGP", [["us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "optional"], ["csgp:PaymentsToAcquirePropertyAndEquipmentAndOtherAssets", "optional"]], "Purchases of property for new campuses + other property and equipment", "10-K filed 2026-02-26 (0001057352-26-000020): new campuses 307m + other property, equipment and assets 82m = 389m"],
    ["NEE", [["nee:CapitalExpendituresOfFPL"], ["nee:IndependentPowerInvestments"], ["nee:OtherCapitalExpenditures", "optional"], ["nee:ProceedsPaymentsFromOtherCapitalExpenditures", "optional"]], "Capital expenditures of FPL + independent power and other investments of NEER + other capital expenditures", "10-K filed 2026-02-13 (0000753308-26-000015): FPL 8,719m + NEER 15,332m + other 2m = 24,053m, all under NextEra's own tags; NEER's investments are its wind, solar and storage build-out, and nuclear fuel purchases (553m) are left out as fuel, as everywhere else"],
    ["TPL", [["tpl:PaymentsToAcquireEquipmentAndOtherAcquisitionOfRealEstate"]], "Purchase of fixed assets", "10-K filed 2026-02-18 (0001811074-26-000018): purchase of fixed assets 59.531m, under Texas Pacific Land's own tag (royalty interest and real estate acquisitions are separate lines, not capital expenditure)"],
  ].map(([ticker, parts, label, cite]): SupplementRule => ({
    ticker: ticker as string,
    line: "capitalExpenditure",
    read: (parts as string[][]).map(([concept, optional]) => ({ concept: concept!, ...(optional ? { optional: true as const } : {}) })),
    combine: (parts as string[][]).length > 1 ? "sum" : "one",
    mode: "replace",
    label: label as string,
    why: `${cite as string}.`,
  })),

  // Debt: every borrowing line of the balance sheet.
  ...debt(
    "ES",
    [{ concept: "us-gaap:NotesPayable" }, { concept: "us-gaap:LongTermDebtCurrent" }, { concept: "es:RateReductionBondsCurrent", optional: true }],
    [{ concept: "us-gaap:LongTermDebtNoncurrent" }, { concept: "es:RateReductionBonds", optional: true }],
    "Notes payable, long-term debt and rate reduction bonds",
    "Eversource's rate reduction bonds carry its own tags, and its notes payable a tag the mapping reads only as a last resort: 10-K filed 2026-02-17 (0001628280-26-008461), notes payable 1,525.4m + current long-term debt 1,392.9m + current rate reduction bonds 43.2m + long-term debt 26,872.4m + rate reduction bonds 280.9m = 30,114.9m.",
    "sum",
  ),
  ...debt(
    "CVNA",
    // The current portion is tagged NotesPayableCurrent; LongTermDebtCurrent is a note's figure (211m in 2025), not a balance sheet line.
    [{ concept: "us-gaap:LinesOfCreditCurrent", optional: true }, { concept: "us-gaap:NotesPayableCurrent", optional: true }],
    [{ concept: "us-gaap:LongTermDebtNoncurrent" }],
    "Revolving facilities, current portion and long-term debt",
    "10-K filed 2026-02-18 (0001690820-26-000009): short-term revolving facilities 58m + current portion of long-term debt 227m + long-term debt 4,830m = 5,115m; the company facts' figures added to 5,041m.",
    "sum",
  ),
  ...debt(
    "GM",
    ["gm:AutomotiveMember", "gm:GmFinancialMember"].map((member) => ({ concept: "us-gaap:DebtCurrent", dimensions: { "gm:BusinessGroupAxis": member } })),
    ["gm:AutomotiveMember", "gm:GmFinancialMember"].map((member) => ({ concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", dimensions: { "gm:BusinessGroupAxis": member } })),
    "Automotive and GM Financial debt, as the balance sheet shows them",
    "GM tags its balance sheet's debt lines only by business (Automotive, GM Financial); the company facts' total, 131,574m from a note, is not on the balance sheet. 10-K filed 2026-01-27 (0001467858-26-000013): Automotive 656m + 15,591m and GM Financial 35,012m + 79,018m = 130,277m. GM's treatment is unchanged: consolidated, GM Financial's debt included.",
    "sum",
  ),
  ...debt(
    "KR",
    [{ concept: "kr:LongTermDebtAndFinanceLeaseCurrent" }],
    [{ concept: "kr:LongTermDebtAndFinanceLease" }],
    "Long-term debt including finance leases",
    "Kroger tags its balance sheet's debt lines (including finance lease obligations) under its own names: 10-K filed 2026-03-31 (0001104659-26-037723), current 1,802m + long-term 15,764m = 17,566m; the company facts' long-term debt alone is 15,875m.",
    "one",
  ),

  // Net income attributable to the company's shareholders.
  {
    ticker: "LYB",
    line: "netIncome",
    read: [{ concept: "lyb:NetIncomeAvailableToCompanyShareholders" }],
    combine: "one",
    mode: "replace",
    label: "Net income attributable to the company's shareholders",
    why: "LyondellBasell tags the income statement's net income attributable to its shareholders under its own name, after dividends to redeemable noncontrolling interests: 10-K filed 2026-02-20 (0001489393-26-000012), net loss (738)m, attributable to the company's shareholders (745)m.",
  },

  // Operating income on the consolidated statement, where the company facts carry a segment total.
  // ── Acquired in-process R&D tagged under the company's own name ───────────
  {
    ticker: "BMY",
    line: "acquiredResearchAndDevelopment",
    read: [{ concept: "bmy:AcquiredIPRD" }],
    combine: "one",
    mode: "fill",
    label: "Acquired in-process research and development (Acquired IPRD)",
    why: "Bristol-Myers Squibb tags its acquired IPRD line, in-process R&D bought outside a business combination and expensed, under its own name (bmy:AcquiredIPRD), so the SEC's data has none: 10-K filed 2026-02-11 (0000014272-26-000004), 3,721m in 2025, 13,373m in 2024, 913m in 2023; 10-Q filed 2026-10-29 (0000014272-26-000024), 1,651m in the nine months to 2026-09-30.",
  },
  {
    ticker: "REGN",
    line: "acquiredResearchAndDevelopment",
    read: [{ concept: "regn:AcquiredInProcessResearchAndDevelopment" }],
    combine: "one",
    mode: "fill",
    label: "Acquired in-process research and development",
    why: "Regeneron tags its acquired in-process research and development line under its own name (regn:AcquiredInProcessResearchAndDevelopment), so the SEC's data has none: 10-K filed 2026-02-04 (0000872589-26-000008), 124.1m in 2025, 101.0m in 2024, 186.1m in 2023; 10-Q filed 2026-10-30 (0000872589-26-000034), 250.4m in the nine months to 2026-09-30.",
  },

  // ── Asset write-downs inside the restructuring charges ────────────────────
  // Where a filing splits its restructuring charges by type of cost, the write-downs are an impairment, added back in
  // full, and only the cash costs are tested for recurrence (workspace/adjustments.ts). Fiscal years only. Those whose
  // impairment line as filed already carries the write-downs fill restructuringWriteDownsInImpairment, so they are
  // added back once. Write-downs read from a 10-K's words, not its XBRL, are in stated-write-downs.json.
  {
    ticker: "BAX",
    line: "restructuringWriteDowns",
    read: [{ concept: "us-gaap:RestructuringCharges", dimensions: { [COST_TYPE]: "bax:AssetImpairmentMember" } }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Asset impairments within the restructuring charges",
    why: "Baxter splits its restructuring charges by type of cost (RestructuringCharges by RestructuringCostAndReserveAxis), asset impairments apart from severance and other costs; its goodwill impairments are a line of their own: 10-K filed 2026-02-12 (0001628280-26-007733), 38m of 162m in 2025, 39m of 146m in 2024, 18m of 141m in 2023 (restated for the kidney care sale); 10-K filed 2025-02-21 (0001628280-25-007201), 10m in 2022; 10-K filed 2024-02-08 (0001628280-24-003932), 16m in 2021.",
  },
  {
    ticker: "BKR",
    line: "restructuringWriteDownsInImpairment",
    read: [{ concept: "us-gaap:RestructuringCharges", dimensions: { [COST_TYPE]: "bkr:LongLivedAssetImpairmentsMember" } }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Long-lived asset impairments within the restructuring charges",
    why: "Baker Hughes splits its restructuring charges by type of cost, long-lived asset impairments apart: 10-K filed 2026-02-05 (0001701605-26-000007), 53m of 215m in 2025, 77m of 260m in 2024, (2)m in 2023. Its impairment line (ImpairmentOfLongLivedAssetsHeldForUse, 77m in 2024) carries them too.",
  },
  {
    ticker: "CAT",
    line: "restructuringWriteDowns",
    read: [
      {
        concept: "us-gaap:RestructuringCharges",
        dimensions: { [COST_TYPE]: "cat:LonglivedassetimpairmentsMember" },
        mayAlsoCarry: { "us-gaap:IncomeStatementLocationAxis": "us-gaap:OtherOperatingIncomeExpenseMember" },
      },
    ],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Long-lived asset impairments within the restructuring costs",
    why: "Caterpillar splits its restructuring costs by type, long-lived asset impairments apart from employee separations, contract terminations and the loss on divestitures (586m in 2023, a loss on a sale, not a write-down, so left with the restructuring): 10-K filed 2026-02-13 (0000018230-26-000008), 17m in 2025, 6m in 2024, 3m in 2023; 10-K filed 2024-02-16 (0000018230-24-000009), 6m in 2022.",
  },
  {
    ticker: "GEN",
    line: "restructuringWriteDowns",
    read: [{ concept: "us-gaap:RestructuringCharges", dimensions: { [COST_TYPE]: "gen:AssetWriteoffsAndImpairmentsMember" } }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Asset write-offs and impairments within the restructuring charges",
    why: "Gen Digital splits its restructuring, transition and other costs by type, asset write-offs and impairments apart: 10-K filed 2026-05-21 (0000849399-26-000017), none in fiscal 2026 or 2025, 1m in fiscal 2024; 10-K filed 2024-05-16 (0000849399-24-000036), 4m in fiscal 2023, 5m in fiscal 2022.",
  },
  {
    ticker: "HON",
    line: "restructuringWriteDowns",
    read: [{ concept: "us-gaap:RestructuringAndRelatedCostIncurredCost", dimensions: { [COST_TYPE]: "hon:TangibleAndIntangibleAssetImpairmentMember" } }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Asset impairments within the restructuring charges",
    why: "Honeywell splits its restructuring charges by type of cost, asset impairments apart from severance and exit costs; its goodwill impairment (724m in 2025) is a line of its own: 10-K filed 2026-02-17 (0000773840-26-000013), 11m in 2025, 22m in 2024, 41m in 2023; 10-K filed 2024-02-16 (0000773840-24-000014), 176m in 2022, 117m in 2021.",
  },
  {
    ticker: "PFE",
    line: "restructuringWriteDowns",
    read: [{ concept: "pfe:RestructuringAssetImpairmentCharges" }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Asset impairments within the restructuring charges",
    why: "Pfizer tags the asset impairments within its restructuring charges under its own name (pfe:RestructuringAssetImpairmentCharges); its other asset impairments (4,940m in 2025) sit in other deductions apart: 10-K filed 2026-02-26 (0000078003-26-000026), 349m in 2025, 432m in 2024, 227m in 2023; 10-K filed 2024-02-22 (0000078003-24-000039), 52m in 2022, 53m in 2021.",
  },
  {
    ticker: "HSIC",
    line: "restructuringWriteDowns",
    read: [{ concept: "hsic:RestructuringReserveSettledWithoutCashAssetImpairrmentsAndAcceleratedDepreciationAndAmortization" }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Asset impairments and accelerated depreciation within the restructuring costs",
    why: "Henry Schein tags the non-cash part of its restructuring costs, asset impairments and accelerated depreciation and amortization, under its own name: 10-K filed 2026-02-24 (0001000228-26-000013), 2m in 2025, 19m in 2024; 10-K filed 2024-02-28 (0001000228-24-000011), 15m in 2023, 47m in 2022.",
  },
  {
    ticker: "AMCR",
    line: "restructuringWriteDowns",
    read: [{ concept: "amcr:FixedAssetRelatedRestructuringCosts" }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Fixed asset related expenses within the restructuring costs",
    why: "Amcor splits its restructuring expenses by type, fixed asset related expenses (net of gains on disposals) apart from employee and other expenses: 10-K filed 2026-08-14 (0001748790-26-000022), 21m in fiscal 2026 (after a 25m gain), 2m in 2025, 20m in 2024; 10-K filed 2024-08-16 (0001748790-24-000022), 18m in 2023, 4m in 2022.",
  },
  {
    ticker: "JCI",
    line: "restructuringWriteDownsInImpairment",
    read: [
      { concept: "us-gaap:RestructuringCharges", dimensions: { [COST_TYPE]: "jci:FixedAssetImpairmentMember" } },
      { concept: "us-gaap:RestructuringCostsAndAssetImpairmentCharges" },
    ],
    combine: "first",
    mode: "fill",
    annualOnly: true,
    label: "Non-cash charges within the restructuring and impairment costs",
    why: "Johnson Controls files one line, restructuring and impairment costs, and states its non-cash part in the cash flow statement (RestructuringCostsAndAssetImpairmentCharges); for fiscal 2026 it splits the restructuring by type, fixed asset impairments apart: 10-K filed 2026-11-12 (0000833444-26-000108), 73m of 190m in fiscal 2026, 427m of 546m in 2025, 411m of 510m in 2024; 10-K filed 2024-11-19 (0000833444-24-000064), 827m of 1,049m in 2023, 555m of 701m in 2022. Its impairment line (goodwill, 184m and 230m) is within them.",
  },
  {
    ticker: "BDX",
    line: "restructuringWriteDownsInImpairment",
    read: [{ concept: "us-gaap:RestructuringReserveSettledWithoutCash2" }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Non-cash settlements within the restructuring costs",
    why: "Becton Dickinson tags the non-cash settlements of its restructuring costs, asset impairments, disposals and inventory write-offs, in its reserve table: 10-K filed 2026-11-24 (0000010795-26-000039), 465m of 642m in fiscal 2026, 43m in 2025, 99m in 2024; 10-K filed 2024-11-27 (0000010795-24-000084), 30m in 2023, 25m in 2022. Its impairment line (450m in 2026) carries the 2026 write-downs too.",
  },
  {
    ticker: "NDAQ",
    line: "restructuringWriteDowns",
    read: [{ concept: "us-gaap:RestructuringCostsAndAssetImpairmentCharges" }],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Non-cash restructuring charges (asset impairments)",
    why: "Nasdaq states the non-cash part of its restructuring charges in the cash flow statement, its property and equipment asset impairments: 10-K filed 2026-02-12 (0001628280-26-007703), 1m of 42m in 2025, 37m of 116m in 2024, 12m of 80m in 2023; 10-K filed 2024-02-21 (0001120193-24-000006), none in 2022 or 2021. Its lease impairments (23m in 2023) are in occupancy, apart.",
  },

  {
    ticker: "DIS",
    line: "operatingIncome",
    read: [
      { concept: "us-gaap:Revenues" },
      { concept: "us-gaap:CostsAndExpenses", sign: -1 },
      { concept: "us-gaap:RestructuringSettlementAndImpairmentProvisions", sign: -1, optional: true },
    ],
    combine: "sum",
    mode: "replace",
    label: "Revenues − total costs and expenses − restructuring and impairment charges",
    why: "Disney's income statement shows no operating income; the company facts' OperatingIncomeLoss is its total segment operating income, before corporate and unallocated shared expenses, restructuring and impairment charges and the amortization of acquired intangibles (which depreciation and amortization adds back), and after equity in the income of investees. 10-K filed 2026-11-17 (0001744489-26-000066): segment operating income 19,728m in fiscal 2026 against revenues 102,344m − total costs and expenses 85,847m − restructuring and impairment charges 1,456m = 15,041m on the consolidated statement; fiscal 2024 (10-K filed 2024-11-14, 0001744489-24-000276), 15,601m against 91,361m − 79,447m − 3,595m = 8,319m.",
  },

];

// ── Spin-offs: a parent's segment stands in for the years before the spin ────

/**
 * A company spun off so recently that it has filed no annual report of its own: the years before the spin are
 * its parent's segment as the parent's 10-Ks (and, where the quarters match, 10-Qs) report it, by the segment's
 * dimension. Revenue, segment profit (for operating income), D&A and capital expenditure only: no net
 * income, debt or share count, which belonged to the parent; those come from the company's own filings since.
 */
export interface SegmentPredecessor {
  parent: { cik: string; name: string };
  /** The segment, as the parent names it. */
  segment: string;
  /** The last period end the parent's figures may fill. */
  through: string;
  /** Read the parent's 10-Ks only, when its quarters end on other days than the company's. */
  annualOnly?: true;
  /** Shown in the app with the company: what its years before the spin are. */
  note: string;
}

export const SEGMENT_PREDECESSORS: Record<string, SegmentPredecessor> = {
  HONA: {
    parent: { cik: "0000773840", name: "Honeywell" },
    segment: "Aerospace Technologies",
    // Honeywell's quarters end on other days than Honeywell Aerospace's, so its 10-Ks only: years to 2025.
    through: "2025-12-31",
    annualOnly: true,
    note: "Honeywell Aerospace was spun off from Honeywell in June 2026. Its years before then are Honeywell's Aerospace Technologies segment from Honeywell's 10-Ks (revenue, segment profit as operating income, D&A and capital expenditure), not full statements; its quarters, debt and share count are its own.",
  },
  VYLR: {
    parent: { cik: "0001755672", name: "Corteva" },
    segment: "Seed",
    through: "2026-09-30",
    note: "Vylor was spun off from Corteva in 2026. Its periods before its first quarterly report are Corteva's Seed segment from Corteva's 10-Ks and 10-Qs (revenue, segment operating EBITDA less D&A as operating income, D&A and capital expenditure), not full statements; its debt and share count are its own.",
  },
};

/** The rules that read a parent's segment for each line, for the periods its spin-off has no figure of its own. */
function segmentHistory(
  ticker: string,
  members: string[],
  lines: Partial<Record<SupplementLine, { read: (dimensions: Record<string, string>) => ConceptRead[]; combine: SupplementRule["combine"]; label: string }>>,
  why: string,
): SupplementRule[] {
  const predecessor = SEGMENT_PREDECESSORS[ticker]!;
  // Segment facts may also be marked as the operating segments' and, for assets, the continuing operations'.
  const mayAlsoCarry = { ...OPERATING_SEGMENTS, "us-gaap:StatementOperatingActivitiesSegmentAxis": "us-gaap:SegmentContinuingOperationsMember" };
  return Object.entries(lines).map(([line, spec]) => ({
    ticker,
    line: line as SupplementLine,
    // The members in order (a segment renamed): each period takes the first that reports it.
    read: members.flatMap((member) => spec!.read({ [SEGMENT]: member }).map((read) => ({ ...read, mayAlsoCarry }))),
    combine: spec!.combine,
    mode: "fill",
    label: `${predecessor.parent.name}'s ${predecessor.segment} segment: ${spec!.label}`,
    why,
    from: predecessor.parent,
    through: predecessor.through,
    ...(predecessor.annualOnly ? { annualOnly: true as const } : {}),
  }));
}

SUPPLEMENTS.push(
  ...segmentHistory(
    "HONA",
    ["hon:AerospaceTechnologiesMember", "hon:AerospaceMember"],
    {
      revenue: { read: (dimensions) => [{ concept: "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax", dimensions }], combine: "first", label: "net sales" },
      operatingIncome: { read: (dimensions) => [{ concept: ["us-gaap:OperatingIncomeLoss", "hon:SegmentReportingSegmentProfitLoss"], dimensions }], combine: "first", label: "segment profit" },
      depreciationAndAmortization: { read: (dimensions) => [{ concept: "us-gaap:DepreciationDepletionAndAmortization", dimensions }], combine: "first", label: "depreciation and amortization" },
      capitalExpenditure: { read: (dimensions) => [{ concept: "us-gaap:SegmentExpenditureAdditionToLongLivedAssets", dimensions }], combine: "first", label: "capital expenditures" },
    },
    "Honeywell Aerospace has filed no annual report of its own; Honeywell's 10-K filed 2026-02-17 (0000773840-26-000013) reports the Aerospace Technologies segment for 2023 to 2025 by segment dimension: net sales 17,510m, segment profit 4,284m, depreciation and amortization 380m, capital expenditures 404m in 2025 (earlier 10-Ks name the segment Aerospace).",
  ),
  ...segmentHistory(
    "VYLR",
    ["ctva:SeedMember"],
    {
      revenue: { read: (dimensions) => [{ concept: "us-gaap:Revenues", dimensions }], combine: "first", label: "net sales" },
      operatingIncome: {
        read: (dimensions) => [
          { concept: ["ctva:SegmentoperatingEBITDA", "ctva:SegmentOperatingEBITDA"], dimensions },
          { concept: "us-gaap:DepreciationDepletionAndAmortization", dimensions, sign: -1 },
        ],
        combine: "sum",
        label: "segment operating EBITDA less depreciation and amortization",
      },
      depreciationAndAmortization: { read: (dimensions) => [{ concept: "us-gaap:DepreciationDepletionAndAmortization", dimensions }], combine: "first", label: "depreciation and amortization" },
      capitalExpenditure: { read: (dimensions) => [{ concept: "us-gaap:SegmentExpenditureAdditionToLongLivedAssets", dimensions }], combine: "first", label: "capital expenditures" },
    },
    "Vylor has filed one quarterly report of its own; Corteva's 10-K filed 2026-02-12 (0001755672-26-000004) reports the Seed segment by segment dimension: net sales 9,898m, segment operating EBITDA 2,636m, depreciation and amortization 780m, capital expenditures 377m in 2025. Corteva's Seed segment and Vylor's own 10-Q agree for 2025's nine months (net sales 8,161m in both).",
  ),
);

// Each kind's own rules, kept in its own file (mapping/sectorSupplements) and owned by that kind's data builder.
SUPPLEMENTS.push(...SECTOR_SUPPLEMENTS);

export const supplementsFor = (ticker: string): SupplementRule[] => SUPPLEMENTS.filter((rule) => rule.ticker === ticker.toUpperCase());
export { CLASS as CLASS_OF_STOCK_AXIS };
