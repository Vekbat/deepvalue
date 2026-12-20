import { z } from "zod";
import { sha } from "../../src/data/contentDigest";
import { filingWords } from "../../src/data/sector/text/filingWords";
import { filingUrl, type CompanyFinancials } from "../../src/data/model";
import type { RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import type { PeriodicTarget } from "./submissionWindow";
import { IssuerDataError } from "../../src/data/providers/types";

// Full liability roll-ups, in presentation order, including operating rows.
// A different label, additional line or missing subtotal requires review.
// Each document presents the latest column first, followed by the comparative.
const rules = {
  AIZ: {cik:"0001267238",scale:1e6,lines:["Future policy benefits and expenses","Unearned premiums",
    "Claims and benefits payable","Commissions payable","Funds held under reinsurance",
    "Accounts payable and other liabilities","Debt","Liabilities held for sale"],funded:["Debt"]},
  EG: {cik:"0001095073",scale:1e6,lines:["Reserve for losses and loss adjustment expenses","Unearned premium reserve",
    "Funds held under reinsurance treaties","Amounts due to reinsurers","Losses in course of payment",
    "Senior notes","Long-term notes","Borrowings from FHLB","Accrued interest on debt and borrowings",
    "Unsettled securities payable","Other liabilities"],funded:["Senior notes","Long-term notes","Borrowings from FHLB"]},
  IBKR: {cik:"0001381197",scale:1e6,lines:["Short-term borrowings","Securities loaned",
    "Financial instruments sold, but not yet purchased, at fair value","Total payables"],funded:["Short-term borrowings"]},
  NTRS: {cik:"0000073124",scale:1e6,lines:["Total Deposits","Federal Funds Purchased",
    "Securities Sold Under Agreements to Repurchase","Other Borrowings","Senior Notes","Long-Term Debt","Other Liabilities"],
    funded:["Other Borrowings","Senior Notes","Long-Term Debt"]},
  RJF: {cik:"0000720005",scale:1e6,lines:["Bank deposits","Collateralized financings","Trading liabilities",
    "Derivative liabilities","Brokerage client payables","Accrued compensation, commissions and benefits",
    "Other payables","Other borrowings","Senior notes payable"],funded:["Other borrowings","Senior notes payable"]},
  WRB: {cik:"0000011544",scale:1e3,lines:["Reserves for losses and loss expenses","Unearned premiums","Due to reinsurers",
    "Trading account securities sold but not yet purchased","Current and deferred federal and foreign income taxes",
    "Other liabilities","Subordinated debentures","Senior notes and other debt"],funded:["Subordinated debentures","Senior notes and other debt"]},
  RDDT: {cik:"0001713445",scale:1e3,lines:["Accounts payable","Operating lease liabilities",
    "Accrued expenses and other current liabilities","Total current liabilities",
    "Operating lease liabilities, noncurrent","Other noncurrent liabilities"],funded:[]},
};
const amount=z.int().nonnegative();
const schedule=z.strictObject({
  accession:z.string(),period:z.iso.date(),document:z.string().regex(/^[\w-]+\.html?$/i),
  sha256:z.string().regex(/^[a-f0-9]{64}$/),assets:amount,liabilities:amount,
  lines:z.record(z.string(),amount),interests:z.tuple([amount,amount,amount]).optional(),
  revolver:z.tuple([amount,amount,amount]).optional(),
});
type Schedule=z.infer<typeof schedule>;
type WithSchedule=CompanyFinancials["ltm"] & {fundingSchedule?:Schedule};
const ruleFor=(ticker:string)=>Object.hasOwn(rules,ticker)?rules[ticker as keyof typeof rules]:undefined;

// Extract dated note figures separately. Neither the cover class alone nor
// a missing borrowings line establishes the economic denominator or zero debt.
function whole(n:string,scale:number) {
  const [integer,fraction=""]=n.replaceAll(",","").split(".");
  const places=Math.log10(scale);
  return fraction.length<=places ? Number(integer+fraction.padEnd(places,"0")) : NaN;
}
function note(ticker:string,period:string,text:string) {
  const date=new Date(period).toLocaleDateString("en-US",{timeZone:"UTC",year:"numeric",month:"long",day:"numeric"});
  const amounts=(pattern:RegExp,scale:number)=>{
    const values=new Set([...text.matchAll(pattern)].map(m=>m.slice(1).join("|")));
    if(values.size!==1) return;
    return [...values][0].split("|").map(v=>whole(v,scale));
  };
  if(ticker==="IBKR") return {interests:amounts(new RegExp(
    "interests held by IBG, Inc[.] and Holdings as of "+date+"[.] IBG, Inc[.] Holdings Total Ownership % [0-9. %]+ Membership interests ([0-9,]+) ([0-9,]+) ([0-9,]+)","gi"),1)};
  if(ticker==="RDDT") return {revolver:amounts(new RegExp(
    "[$] ([0-9.]+) million, revolving loan and standby letter of credit facility.{1,350}?As of "+date+
    ", we have issued [^.]{1,125}?letters of credit.{0,150}?for an aggregate of [$] ([0-9.]+) million.{1,200}?"+
    "The aggregate available balance under the Revolving Credit Facility was [$] ([0-9.]+) million as of "+date,"gi"),1e6)};
  return {};
}

export function captureFunding(f:CompanyFinancials,target:PeriodicTarget,document:string,body:string) {
  const {ticker,cik}=f.identity, rule=ruleFor(ticker);
  if(!rule || cik!==rule.cik || target.cik!==cik || target.period!==f.source.latestFiledPeriod) return false;
  const text=filingWords(body).replace(/\$\s*/g,"$ ").replace(/\s+/g," ");
  const blocks=[...text.matchAll(/\btotal assets \$ [\d,.]+ \$ [\d,.]+ liabilities\b.{1,2000}?total liabilities \$?\s*[\d,.]+/gi)];
  // Exclude separate parent-only and acquired-company schedules.
  const consolidated=blocks.filter(m=>whole(m[0].split(" ")[3],rule.scale)===f.ltm.balanceSheet?.totalAssets?.value);
  if(consolidated.length!==1) return false;
  const block=consolidated[0][0].replace(/\$ /g,"").replace(/ \(Note \d+\)/gi,"")
    .replace(/ \(including allowances for credit losses of [^()]{1,230}recoverables\)/i,"")
    .replace(/Financial instrument liabilities, at fair value: /i,"")
    .replace(/Payables Customers [\d,.]+ [\d,.]+ Brokers, dealers, and clearing organizations [\d,.]+ [\d,.]+ Affiliate [\d,.]+ [\d,.]+ Accounts payable, accrued expenses and other liabilities [\d,.]+ [\d,.]+ Interest [\d,.]+ [\d,.]+ /i,"")
    .replace(/Deposits Demand and Other Noninterest-Bearing [\d,. ]+Savings, Money Market and Other Interest-Bearing [\d,. ]+Savings Certificates and Other Time [\d,. ]+Non U.S. Offices — Noninterest-Bearing [\d,. ]+— Interest-Bearing [\d,. ]+/i,"");
  const value=String.raw`(—|\d[\d,]*(?:\.\d+)?)`;
  const pattern="^Total assets "+value+" [0-9,.]+ liabilities(?:(?: and (?:stockholders’ |shareholders’ )?equity)?(?: liabilities)?(?: current liabilities)?)?:? "+
    rule.lines.map(label=>label+" "+value+" (?:—|[0-9,.]+) ").join("")+"total liabilities "+value+"$";
  const match=new RegExp(pattern,"i").exec(block);
  if(!match) return false;
  const values=match.slice(1).map(n=>n==="—"?0:whole(n,rule.scale));
  const parsed=schedule.safeParse({accession:target.accession,period:target.period,document,sha256:sha(body),
    assets:values[0],liabilities:values.at(-1),lines:Object.fromEntries(rule.lines.map((l,i)=>[l,values[i+1]])),
    ...note(ticker,target.period,text)});
  if(!parsed.success || !deriveFunding(f,parsed.data,target.accession)) return false;
  (f.ltm as WithSchedule).fundingSchedule=parsed.data;
  return true;
}

export function deriveFunding(f:CompanyFinancials,raw:unknown,accession:string) {
  const {ticker,cik}=f.identity, rule=ruleFor(ticker), b=f.ltm.balanceSheet;
  const row=schedule.safeParse(raw).data;
  if(!rule || !row || !b || row.accession!==accession || row.period!==b.date || cik!==rule.cik ||
      row.assets!==b.totalAssets?.value || row.liabilities!==b.totalLiabilities?.value) return null;
  const anchor=b.totalAssets.source, equity=b.totalStockholdersEquity;
  const minority=b.minorityInterest, liabilities=b.totalLiabilities.source;
  if(anchor.kind!=="reported" || anchor.tag!=="Assets" || anchor.taxonomy!=="us-gaap" ||
    anchor.end!==b.date || f.filings[anchor.filing]?.accession!==accession ||
    liabilities.kind!=="reported" || liabilities.tag!=="Liabilities" || liabilities.taxonomy!=="us-gaap" ||
    liabilities.end!==b.date || liabilities.filing!==anchor.filing) return null;
  if(equity?.source.kind!=="reported" || equity.source.tag!=="StockholdersEquity" ||
    equity.source.taxonomy!=="us-gaap" || equity.source.end!==b.date || equity.source.filing!==anchor.filing ||
    (["IBKR","RJF","WRB"].includes(ticker) && !minority) ||
    (minority && (minority.source.kind!=="reported" || minority.source.tag!=="MinorityInterest" ||
      minority.source.taxonomy!=="us-gaap" || minority.source.end!==b.date || minority.source.filing!==anchor.filing)) ||
    row.assets!==row.liabilities+equity.value+(minority?.value??0)) return null;
  const l=row.lines;
  if(Object.keys(l).length!==rule.lines.length || !rule.lines.every(k=>Object.hasOwn(l,k))) return null;
  const total=Object.values(l).reduce((a,b)=>a+b,0)-(l["Total current liabilities"]??0);
  // Everest rounds eleven lines independently to whole millions. Its
  // September roll-up exceeds the total by two display units. Require exact
  // XBRL balance and permit at most that published rounding difference.
  if(Math.abs(total-row.liabilities)>(ticker==="EG"?2*rule.scale:0)) return null;
  const debtUSD=rule.funded.reduce((v,k)=>v+l[k],0);
  const common={document:row.document,convention:rule.funded.join(" + ")+" from the reconciled liability schedule."};
  if(ticker==="IBKR") {
    if(!row.interests || row.interests.some(n=>n<=0) || row.interests[0]+row.interests[1]!==row.interests[2]) return null;
    return {...common,debtUSD,economicUnits:row.interests[2]};
  }
  if(ticker==="RDDT") {
    const facility=row.revolver;
    if(!facility || facility[0]<=0 || facility[0]!==facility[1]+facility[2] ||
      b.accountsPayable?.value!==l["Accounts payable"] || b.totalCurrentLiabilities?.value!==l["Total current liabilities"] ||
      l["Accounts payable"]+l["Operating lease liabilities"]+l["Accrued expenses and other current liabilities"]!==l["Total current liabilities"]) return null;
    return {...common,debtUSD:0,convention:"Revolver equals available balance plus outstanding letters. All liabilities reconciled."};
  }
  return debtUSD>0?{...common,debtUSD}:null;
}

export async function collectFunding(f:CompanyFinancials,target:PeriodicTarget,client:Pick<RefreshEdgarClient,"getJson"|"getText">) {
  if(!ruleFor(f.identity.ticker)) return;
  const data=await client.getJson("https://data.sec.gov/submissions/CIK"+target.cik+".json",3600000);
  const {recent}=z.object({filings:z.object({recent:z.object({
    accessionNumber:z.array(z.string()),primaryDocument:z.array(z.string()),
  })})}).parse(data).filings;
  const at=recent.accessionNumber.indexOf(target.accession);
  const name=schedule.shape.document.parse(recent.primaryDocument[at]);
  const body=await client.getText(filingUrl(target.cik,target.accession)+name,86400000);
  if(!captureFunding(f,target,name,body)) throw new IssuerDataError(f.identity.ticker+" funded-debt schedule needs review");
}
