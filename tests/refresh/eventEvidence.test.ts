import { expect, it } from "vitest";
import { sha } from "@/data/contentDigest";
import { collectEventEvidence, EventEvidence } from "../../scripts/refresh/eventEvidence";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { Activity } from "../../scripts/refresh/secActivity";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";

const expected = new Set(directory.map(r => r.cik_str)).size;
const cik = "0000019617", accession = "0000019617-26-654321";
const folder = "https://www.sec.gov/Archives/edgar/data/19617/000001961726654321/";
const day = "2026-12-15", accepted = day + "T17:00:00.000Z";
const none = { count: 0, example: null };
const wrap = (form: string, name: string, content: string) =>
  `<DOCUMENT>\n<TYPE>${form}\n<SEQUENCE>${form==="EX-99.1"?2:1}\n<FILENAME>${name}\n<TEXT><html>${content}</html></TEXT></DOCUMENT>`;
const index = "Index supplement to the prospectus. Rule 424(b)(3) registration statement. " +
  "Product supplement. Hypothetical returns. JPMorgan Chase &amp; Co. This monthly update document " +
  "replaces and supersedes all prior written materials with respect to the Index.";
const dividend = "Declared a quarterly cash dividend of $1.25 per share payable on January 11, 2027.";
const current = (notice: string) => `<html>FORM 8-K <ix:nonNumeric name="dei:EntityCentralIndexKey">${cik}</ix:nonNumeric>
  ${notice} Item 9.01 <a href="press.htm">99.1</a> SIGNATURES</html>`;

async function collect(form: string, content: string, items: string[] = [], press = "",
  file = "main.htm", listed = form) {
  const event = { cik, accession, filed:day, accepted, period:"", form, items, classification:items.includes("2.02")?"results":"other" };
  const activity = Activity.parse({ schema:2, previous:"2026-12-11", session:"2026-12-18",
    sampled:"2026-12-18T23:00:00.000Z", expected, checked:expected, interrupted:false, failures:[],
    digest:"a".repeat(64), changes:[{ symbol:"JPM", periodic:none, deferred:none, reports:[],
      events:{ count:1, example:accession }, queue:[event] }] });
  const recent = { accessionNumber:[accession], form:[listed], filingDate:[day], acceptanceDateTime:[accepted],
    reportDate:[""], items:[items.join(",")], primaryDocument:[file] };
  const urls: string[] = [];
  const documents = await collectEventEvidence(activity, {
    async getJson<T>(url: string) {
      expect(url).toBe("https://data.sec.gov/submissions/CIK" + cik + ".json");
      return { cik, filings: { recent, files:[] } } as T;
    },
    async getText(url: string) {
      urls.push(url);
      if (url === folder + "press.htm") return wrap("EX-99.1","press.htm",press);
      expect(url).toBe(folder + "main.htm");
      return form.startsWith("8-K") ? content : wrap(form, "main.htm", content);
    },
  });
  const replay = EventEvidence.parse(JSON.parse(JSON.stringify(documents)));
  return { activity, documents:replay, urls, result:reviewTransactions(activity,replay) };
}

it("replays JPM index updates only for the exact event and primary bytes", async () => {
  const { activity, documents, result } = await collect("424B3",index);
  expect(result.holds).toEqual([]);
  expect(result.reviews[0]).toMatchObject({ disposition:"product",
    sources:[[folder + "main.htm",sha(wrap("424B3","main.htm",index))]] });
  expect(() => reviewTransactions(activity,documents.concat(documents))).toThrow(/Duplicate/);
  const other = structuredClone(activity);
  other.changes[0].queue[0].accepted = day + "T17:00:01.000Z";
  expect(reviewTransactions(other,documents).holds).toHaveLength(1);
  documents[0].primary.url = folder.replace("/19617/","/1/") + "main.htm";
  expect(reviewTransactions(activity,documents).holds).toHaveLength(1);
  documents[0].primary.body += "changed";
  expect(() => reviewTransactions(activity,documents)).toThrow(/digest/);
});

it("rejects an unconfirmed primary, amended forms, unsafe links and a mixed prospectus", async () => {
  expect((await collect("424B3",index,[],"","../main.htm")).urls).toEqual([]);
  expect((await collect("424B3",index,[],"","main.htm","424B3/A")).urls).toEqual([]);
  expect((await collect("424B3/A",index)).urls).toEqual([]);
  expect((await collect("424B3",index + " Mer<span>ger</span> consideration")).result.holds).toHaveLength(1);
  const external = current("Item 8.01 " + dividend).replace("press.htm","https://example.org/press.htm");
  expect((await collect("8-K",external,["8.01","9.01"],dividend)).urls).toEqual([folder + "main.htm"]);
});

it("requires the linked release to confirm the sole, matching declaration", async () => {
  const check = (release: string) => collect("8-K",current("Item 8.01 " + dividend),["8.01","9.01"],release);
  const { result } = await check(dividend);
  expect(result.reviews[0].disposition).toBe("declared");
  expect(result.reviews[0].sources).toHaveLength(2);
  for (const release of ["",dividend.replace("1.25","1.50"),dividend.replace("2027","2026"),
    dividend.replace("11,","12,"),dividend+" Stock repurchase approved.",
    dividend+" The company also agreed to purchase XYZ for $2 billion in cash.",
    dividend+" A tender offer was completed.",dividend+" We purchased XYZ.",dividend+" The transaction closed.",dividend+" We paid $4,000,000 in cash."])
    expect((await check(release)).result.holds).toHaveLength(1);
});

it("distinguishes meeting and officer notices from mixed corporate actions", async () => {
  const vote = "Schedule 14A Annual Meeting. Availability of proxy materials at ProxyVote.com. " +
    "Elect nine directors and ratify the independent registered public accounting firm.";
  expect((await collect("DEFA14A",vote)).result.reviews[0].disposition).toBe("governance");
  expect((await collect("DEFA14A",vote + " Approve the acquisition.")).result.holds).toHaveLength(1);
  const appointment = current("Item 5.02 Officer appointment. Item 7.01 Press release announcing appointment.");
  const check = (text: string) => collect("8-K",appointment,["5.02","7.01","9.01"],text);
  expect((await check("Officer appointment")).result.reviews[0].disposition).toBe("governance");
  expect((await check("Officer appointment and buyback")).result.holds).toHaveLength(1);
});

it.each(["DEF 14A","DEFA14A"])("requires a routine agenda and rejects conflicting %s notices",async form=>{
  const proxy="SCHEDULE 14A Proxy Statement. Annual meeting. Elect nine directors. Ratify the auditor. Advisory say-on-pay.";
  expect((await collect(form,proxy)).result.reviews[0].disposition).toBe("governance");
  for(const warning of ["Special meeting","Charter amendment","Increase authorized shares","Mer<span>ger</span>",
    "Proxy contest","New equity incentive plan","Tender offer","Private placement"])
    expect((await collect(form,proxy+" "+warning)).result.holds).toHaveLength(1);
});

it.each(["S-8","S-8 POS","EFFECT"])("requires affirmative deregistration for %s",async form=>{
  const notice="Form S-8 employee benefit plan. Deregistering all remaining shares. No additional securities.";
  expect((await collect(form,notice)).result.reviews[0].disposition).toBe("registration");
  for(const t of ["Form S-4 is effective","Form S-8 employee benefit plan",notice+" Offering of common stock",
    notice+" New shares",notice+" Share issuance",notice+" Proposed merger"])
    expect((await collect(form,t)).result.holds).toHaveLength(1);
});

it.each(["8-K","8-K/A"])("screens the entire %s officer notice, including the exhibit",async form=>{
  const body=current("Item 5.02 The board appointed an officer.").replace("FORM 8-K","FORM "+form)
    .replace('<a href="press.htm">99.1</a>',"104 Cover page");
  const inspect=(extra:string)=>collect(form,body.replace("SIGNATURES",extra+" SIGNATURES"),["5.02","9.01"]);
  expect((await inspect("")).result.reviews[0].disposition).toBe("governance");
  for(const extra of ["Debt issuance","Issued common stock","Exhibit 99.1","Share repurchase","Convertible notes",
    "Special dividend","Sale of business","Pending transaction","Item 2.03","Capital update"])
    expect((await inspect(extra)).result.holds).toHaveLength(1);
});

it.each(["7.01","8.01"])("pairs 2.02 + %s only to a sole original same-day periodic filing",async item=>{
  const body=current("Item 2.02 Quarterly financial results. Item "+item+" Release.");
  const press="Quarterly financial results for the fiscal year.";
  const get=(extra:string)=>collect("8-K",body,["2.02",item,"9.01"],press+extra);
  const {activity,documents,result}=await get("");
  expect(result.holds).toHaveLength(1);
  const target={cik,accession:"0000019617-26-654322",form:"10-Q",filed:day,accepted,period:"2026-10-31"};
  const row=activity.changes[0];
  row.reports=[{target,review:"not-requested"}];
  row.periodic={count:1,example:target.accession};
  expect(reviewTransactions(activity,documents).reviews[0]).toMatchObject({disposition:"reconciled",periodicAccession:target.accession});
  for(const conflict of [" Merger"," Offering"," Special dividend"," Buyback"," Outlook"," Issued debt"," Guidance"]) {
    expect(reviewTransactions(activity,(await get(conflict)).documents).holds).toHaveLength(1);
  }
  for(const change of [{form:"10-Q/A"},{period:"2026-06-30"},{accepted:"2026-12-16T11:00:00.000Z"}]) {
    row.reports[0].target={...target,...change};
    expect(reviewTransactions(activity,documents).holds).toHaveLength(1);
  }
  row.reports=[{target,review:"not-requested"},{target:{...target,accession:"0000019617-26-654323"},review:"not-requested"}];
  row.periodic.count=2;
  expect(reviewTransactions(activity,documents).holds).toHaveLength(1);
});

it("holds an earnings release that carries any capital or forward-looking signal, captions included",async()=>{
  // Stripping statement captions from the screen was tried and rejected: the
  // same words carry guidance, borrowing and issuance. These must all hold,
  // including signals the screen used to clear: unsecured or secured notes,
  // "borrow", a term loan, money raised and words split by inline tags.
  const body=current("Item 2.02 Quarterly financial results.");
  const press=(extra:string)=>collect("8-K",body,["2.02","9.01"],"Fourth quarter financial results for the fiscal year."+extra);
  for(const signal of [" We expect diluted EPS of $5.10 to $5.20 next fiscal year.",
    " We raised $500 million through new unsecured notes due 2033."," We will borrow $100 million tomorrow.",
    " Quarterly divi<span>dend</span> of $1.00."," We have 2 million additional shares issued and outstanding effective today.",
    " Net income was $2,514 million, $5.66 per diluted share."," Net cash used in financing activities (2,150).",
    // Found on re-review: a singular or secured note, and words split by inline tags.
    " We raised $500 million through a new unsecured note due 2033."," We raised $500 million through new secured notes maturing in 2033.",
    " We expect dilu<span>ted</span> EPS of $5.10 to $5.20 next fiscal year.",
    " We have 2 million additional shares is<span>sued</span> and outstanding effective today.",
    " We entered into a $300 million term loan."," We raised $250 million in a private sale.",
    " Board declared a quarterly <b>div</b>idend."," Re<span>purchased</span> 3 million shares."," Updated full-year <i>out</i>look."])
    expect((await press(signal)).result.holds,signal).toHaveLength(1);
  // A listed note on the 8-K cover is not a new issue.
  const listed=current("Item 2.02 Quarterly financial results. Securities registered pursuant to Section 12(b) of the Act. "+
    "1.000% Notes due 2028 EX28 New York Stock Exchange Indicate by check mark");
  const quiet=await collect("8-K",listed,["2.02","9.01"],"Fourth quarter financial results for the fiscal year.");
  expect(quiet.result.reviews[0]).toMatchObject({disposition:"filed-basis"});
});

it("distinguishes existing exchange listings and historical agreements from new debt and attachments",async()=>{
  const cover="Securities registered pursuant to Section 12(b) of the Act. 4.500% Senior Notes due 2031 EX31 The NASDAQ Stock Market LLC Indicate by check mark";
  const old="The agreement was filed with the Securities and Exchange Commission as Exhibit 10.2 with the Company’s Form 8-K filed on December 23, 2025.";
  const inspect=(text:string)=>collect("8-K",current(cover+" Item 5.02 The board appointed a director. "+text)
    .replace('Item 9.01 <a href="press.htm">99.1</a>',""),["5.02"]);
  expect((await inspect(old)).result.reviews[0].disposition).toBe("governance");
  for(const conflict of ["New senior notes",old.replace("2025","2026"),old+" Exhibit 10.3","Issued debt",
    old+" Merger",old+' <a href="press.htm">Agreement</a>'])
    expect((await inspect(conflict)).result.holds).toHaveLength(1);
});
