import { describe, expect, it } from "vitest";
import type { CompanySnapshot } from "@/data/providers/demo";
import { fundingEvidence } from "../../scripts/refresh/fundingEvidence";
import { IssuerDataError } from "@/data/providers/types";
import { captureFunding, collectFunding } from "../../scripts/refresh/fundingSchedule";
import legacy from "../../scripts/refresh/legacyFunding.json";
import { snapshotLeverage } from "../../scripts/universe/betas";

// Minimal fixed extracts so weekly price and filing updates cannot roll the test inputs.
const date = "2026-09-30";
const fact = (value: number, tag: string, taxonomy = "us-gaap") => ({
  value, source: { kind: "reported" as const, tag, taxonomy, filing: 0, end: date },
});
const rows = [
  // CIK, filing, balance sheet anchors, 11 December price, shares, expected funded debt ($m).
  ["AIZ", "0001267238", "0001267238-26-000046", "2026-11-05", 36493500000, 30501600000, 300.10, 49066851, 2208.7],
  ["EG", "0001095073", "0001095073-26-000043", "2026-10-30", 62052000000, 47800000000, 388.30, 37042996, 3590],
  ["IBKR", "0001381197", "0001381197-26-000163", "2026-11-05", 243235000000, 219984000000, 77.12, 1701410397, 18],
  ["NTRS", "0000073124", "0000073124-26-000066", "2026-10-29", 167270300000, 153907400000, 154.38, 181117806, 14000.4],
  ["RDDT", "0001713445", "0001713445-26-000116", "2026-10-30", 3962029000, 380321000, 94.78, 193093731, 0],
  ["RJF", "0000720005", "0000720005-26-000086", "2026-11-24", 94430000000, 81226000000, 151.92, 191128182, 4282],
  ["WRB", "0000011544", "0000011544-26-000048", "2026-11-02", 45675961000, 36055288000, 73.28, 371515776, 2838.94],
  ["ARES", "0001176948", "0001628280-26-071628", "2026-11-06", 30287348000, 21388394000, 129.74, 330289340, 4778.244],
  ["BRK-B", "0001067983", "0001193125-26-452412", "2026-11-09", 1303907000000, 540279000000, 560.72, 2124519594, 130783],
  ["KKR", "0001404912", "0001404912-26-000034", "2026-11-09", 415722928000, 335721852000, 90.10, 892139534, 9336.965],
] as const;

function snapshot([ticker, cik, accession, filed, assets, liabilities, price, shares]: typeof rows[number]): CompanySnapshot {
  const empty = { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] };
  const minority=({IBKR:17036000000,RJF:76000000,WRB:10460000} as Record<string,number>)[ticker];
  const b = {
    totalStockholdersEquity:fact(assets-liabilities-(minority??0),"StockholdersEquity"),
    ...(minority?{minorityInterest:fact(minority,"MinorityInterest")}:{}),
    date, totalAssets: fact(assets, "Assets"), totalLiabilities: fact(liabilities, "Liabilities"),
    totalDebt: null, shortTermDebt: null, longTermDebt: null, netDebt: null,
    sharesOutstanding: ticker === "IBKR" || ticker === "ARES" ? null : fact(shares, "EntityCommonStockSharesOutstanding", "dei"),
  };
  const dimensions = (amount: number, tag: string) => fact(amount, "us-gaap:" + tag, "filing");
  const parts = { date, segments: [] };
  if (ticker === "RDDT") Object.assign(b, { accountsPayable: fact(110246000, "AccountsPayableCurrent"),
    totalCurrentLiabilities: fact(357208000, "LiabilitiesCurrent") });
  if (ticker === "NTRS") Object.assign(b, { optionsOutstanding: fact(122887, "StockOptionsOutstandingNumber"),
    optionsExercisePrice: fact(76.72, "StockOptionsOutstandingWeightedAverageExercisePrice") });
  if (ticker === "ARES") Object.assign(parts, {
    corporateDebt: dimensions(4778244000, "LongTermDebt [ConsolidatedEntitiesAxis = ParentCompanyMember]"),
    sharesOutstanding: dimensions(227599348, "CommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassAMember] + us-gaap:CommonStockSharesOutstanding [StatementClassOfStockAxis = NonvotingCommonStockMember]"),
    exchangeableUnits: dimensions(102689992, "CommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassCMember]"),
  });
  if (ticker === "KKR") Object.assign(parts, {
    corporateDebt: dimensions(9336965000, "DebtInstrumentCarryingAmount [LongtermDebtTypeAxis = SeniorNotesAndSubordinatedNotesMember, StatementBusinessSegmentsAxis = AssetManagementAndStrategicHoldingsSegmentsMember]"),
  });
  if (ticker === "BRK-B") {
    b.sharesOutstanding = fact(shares, "dei:EntityCommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassAMember] × 1,500 + dei:EntityCommonStockSharesOutstanding [StatementClassOfStockAxis = CommonClassBMember]", "filing");
    const rail = "DebtAndCapitalLeaseObligations [ConsolidatedEntitiesAxis = SubsidiariesMember, ProductOrServiceAxis = RailroadUtilitiesAndEnergyMember, LegalEntityAxis = ";
    const llc = "us-gaap:" + rail + "BurlingtonNorthernSantaFeLLCAndSubsidiariesMember]";
    Object.assign(parts, {
      corporateDebt: dimensions(45767000000, "DebtAndCapitalLeaseObligations [ProductOrServiceAxis = InsuranceAndOtherMember]"),
      segments: [
        { name: "BNSF", debt: dimensions(23527000000, rail + "BurlingtonNorthernSantaFeAndSubsidiariesMember] + " + llc) },
        { name: "Berkshire Hathaway Energy", debt: dimensions(61489000000, "DebtAndCapitalLeaseObligations [ProductOrServiceAxis = RailroadUtilitiesAndEnergyMember] − " + llc) },
      ],
    });
  }
  return {
    quote: { ticker, price, asOf: "2026-12-11" },
    financials: {
      identity: { ticker, cik }, currency: "USD", source: { provider: "sec-edgar", latestFiledPeriod: date },
      filings: [{ accession, form: ticker === "RJF" ? "10-K" : "10-Q", filed }],
      ltm: { balanceSheet: b }, annual: empty, quarterly: empty, sector: { kind: "parts", ltm: parts },
    },
  } as unknown as CompanySnapshot;
}

describe("issuer-specific funding for Hamada unlevering", () => {
  for (const row of rows) it(`ties ${row[0]} gross leverage to the 11 December close`, () => {
    const [ticker, , accession, , , , price, shares, millions] = row;
    const data = snapshot(row);
    const evidence = fundingEvidence(data);
    expect(evidence?.url).toContain(accession.replaceAll("-", ""));
    expect(evidence?.debtUSD).toBeCloseTo(millions * 1e6, 2);
    const marketCap = price * shares + (ticker === "NTRS" ? 122887 * (price - 76.72) : 0);
    expect(snapshotLeverage(data)?.debtToEquity).toBeCloseTo(millions * 1e6 / marketCap, 12);
    data.financials.filings.push({ accession: "0000000000-26-000099", form: "10-Q/A", filed: "2026-12-01" });
    expect(snapshotLeverage(data)).toBeNull();
  });

  it("never infers a debt-free Reddit from incomplete liabilities or a replacement accession", () => {
    const data = snapshot(rows[4]);
    data.financials.ltm.balanceSheet!.accountsPayable = null;
    expect(snapshotLeverage(data)).toBeNull();
    const amended = snapshot(rows[4]);
    amended.financials.filings[0].accession = "0001713445-26-000117";
    expect(snapshotLeverage(amended)).toBeNull();
  });

  it("rejects partial debt, unrelated assets, pre-filing prices and stale periods", () => {
    const data = snapshot(rows[0]);
    data.financials.ltm.balanceSheet!.longTermDebt = fact(123, "LongTermDebt");
    expect(snapshotLeverage(data)).toBeNull();
    data.financials.ltm.balanceSheet!.longTermDebt = null;
    data.financials.ltm.balanceSheet!.totalAssets!.value++;
    expect(snapshotLeverage(data)).toBeNull();
    data.financials.ltm.balanceSheet!.totalAssets!.value--;
    data.quote!.asOf = "2026-11-04";
    expect(snapshotLeverage(data)).toBeNull();
    data.quote!.asOf = "2027-03-05";
    data.financials.source.latestFiledPeriod = "2026-12-31";
    expect(snapshotLeverage(data)).toBeNull();
  });

  it("requires both Berkshire segments and reprices the debt from matching KKR facts", () => {
    const berkshire = snapshot(rows[8]);
    const sector = berkshire.financials.sector;
    if (sector?.kind !== "parts") throw new Error("Missing test sector");
    sector.ltm!.segments.pop();
    expect(snapshotLeverage(berkshire)).toBeNull();
    const kkr = snapshot(rows[9]);
    const parts = kkr.financials.sector;
    if (parts?.kind !== "parts") throw new Error("Missing test sector");
    parts.ltm!.corporateDebt!.value = 9_000_000_000;
    expect(fundingEvidence(kkr)?.debtUSD).toBe(9_000_000_000);
    parts.ltm!.corporateDebt = fact(9_000_000_000, "Debt");
    expect(snapshotLeverage(kkr)).toBeNull();
  });
});

for (const row of rows) it("recalculates "+row[0]+" from a simulated FY26 10-K and rejects mismatched facts",async ()=>{
  const [ticker,cik,,,,,,,millions]=row;
  const f=snapshot(row);
  const period="2026-12-31";
  const next:CompanySnapshot=JSON.parse(JSON.stringify(f).replaceAll(date,period));
  const target={cik,period,accession:cik+"-27-123456",form:"10-K",filed:"2027-02-10",accepted:"2027-02-10T19:00:00.000Z"};
  next.financials.filings=[target];
  next.quote!.asOf="2027-02-12";
  const b=next.financials.ltm.balanceSheet!;
  const old=legacy[ticker as keyof typeof legacy];
  let delta=0;
  if(old) {
    expect(fundingEvidence(next)).toBeNull();
    const scale=["RDDT","WRB"].includes(ticker)?1000:1e6;
    const lines:Record<string,number>={...old.schedule.lines};
    const keys:Record<string,string>={AIZ:"Debt",EG:"Senior notes",IBKR:"Short-term borrowings",
      NTRS:"Long-Term Debt",RJF:"Other borrowings",WRB:"Subordinated debentures"};
    if(keys[ticker]) {
      delta=2e6;
      lines[keys[ticker]]+=delta;
      b.totalAssets!.value+=delta;
      b.totalLiabilities!.value+=delta;
    }
    const note=ticker==="IBKR"?" interests held by IBG, Inc. and Holdings as of December 31, 2026. IBG, Inc. Holdings Total Ownership % 27 % 73 % 100 % Membership interests 460,000,000 1,240,000,000 1,700,000,000":
      ticker==="RDDT"?" $500 million, revolving loan and standby letter of credit facility. As of December 31, 2026, we have issued four letters of credit for an aggregate of $6 million. The aggregate available balance under the Revolving Credit Facility was $494 million as of December 31, 2026.":"";
    const body="Total assets $ "+b.totalAssets!.value/scale+" $ 1 Liabilities "+
      Object.entries(lines).map(([key,value])=>key+" "+value/scale+" 1").join(" ")+
      " Total liabilities "+b.totalLiabilities!.value/scale+note;
    const read=(html:string)=>captureFunding(next.financials,target,"next.htm","<html>"+html+"</html>");
    await expect(collectFunding(next.financials, target, {
      getJson: async <T>() => ({ filings: { recent: { accessionNumber: [target.accession], primaryDocument: ["next.htm"] } } }) as T,
      getText: async () => "<html>" + body.replace(Object.keys(lines)[0], "Changed caption") + "</html>",
    })).rejects.toBeInstanceOf(IssuerDataError);
    expect(read(body.replace("Total liabilities","Convertible notes 30 1 Total liabilities"))).toBe(false);
    if(note) expect(read(body.replace(note,""))).toBe(false);
    expect(captureFunding(next.financials,{...target,accession:cik+"-27-654321"},"wrong.htm",body)).toBe(false);
    expect(read(body)).toBe(true);
    if(ticker==="IBKR") expect(fundingEvidence(next)?.economicUnits).toBe(1700000000);
    b.totalStockholdersEquity!.value++;
    expect(fundingEvidence(next)).toBeNull();
    b.totalStockholdersEquity!.value--;
  }
  expect(fundingEvidence(next)).toMatchObject({period,accession:target.accession,debtUSD:Math.round(millions*1e6)+delta});
  expect(snapshotLeverage(next)).not.toBeNull();
  b.totalLiabilities!.source={...fact(1,"Liabilities").source,end:date};
  expect(fundingEvidence(next)).toBeNull();
});
