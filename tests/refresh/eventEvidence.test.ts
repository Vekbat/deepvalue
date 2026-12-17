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
  // The queue's classification (submissionWindow.ts classify): a tripwire item can be a transaction or a financing.
  const classification = items.some(i=>["2.01","5.01"].includes(i)) ? "transaction" :
    items.some(i=>["2.03","2.04","3.02","3.03"].includes(i)) ? "financing" : items.includes("2.02") ? "results" : "other";
  const event = { cik, accession, filed:day, accepted, period:"", form, items, classification };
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

// Owner decision D6 (Dec 17 2026): a filing no rule covers and no document clears publishes on the filed statements
// with the generic cited note, never cleared and never a hold.
type Review = ReturnType<typeof reviewTransactions>;
const unreviewed = (result: Review) => [result.reviews[0].disposition, result.holds, result.filedBasis.map(f => f.ticker)];
const WITHHELD = ["unresolved", [expect.stringMatching(/withholds JPM$/)], []];
const NOTED = ["filed-basis", [], ["JPM"]];

it("replays JPM index updates only for the exact event and primary bytes", async () => {
  const { activity, documents, result } = await collect("424B3",index);
  expect(result.holds).toEqual([]);
  expect(result.reviews[0]).toMatchObject({ disposition:"product",
    sources:[[folder + "main.htm",sha(wrap("424B3","main.htm",index))]] });
  expect(() => reviewTransactions(activity,documents.concat(documents))).toThrow(/Duplicate/);
  const other = structuredClone(activity);
  other.changes[0].queue[0].accepted = day + "T17:00:01.000Z";
  expect(unreviewed(reviewTransactions(other,documents))).toEqual(NOTED);
  documents[0].primary.url = folder.replace("/19617/","/1/") + "main.htm";
  expect(unreviewed(reviewTransactions(activity,documents))).toEqual(NOTED);
  documents[0].primary.body += "changed";
  expect(() => reviewTransactions(activity,documents)).toThrow(/digest/);
});

it("rejects an unconfirmed primary, amended forms, unsafe links and a mixed prospectus", async () => {
  expect((await collect("424B3",index,[],"","../main.htm")).urls).toEqual([]);
  expect((await collect("424B3",index,[],"","main.htm","424B3/A")).urls).toEqual([]);
  expect((await collect("424B3/A",index)).urls).toEqual([]);
  expect(unreviewed((await collect("424B3",index + " Mer<span>ger</span> consideration")).result)).toEqual(NOTED);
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
    expect(unreviewed((await check(release)).result)).toEqual(NOTED);
});

it("distinguishes meeting and officer notices from mixed corporate actions", async () => {
  const vote = "Schedule 14A Annual Meeting. Availability of proxy materials at ProxyVote.com. " +
    "Elect nine directors and ratify the independent registered public accounting firm.";
  // A proxy clears by its form alone (plan P1), unread: a deal it solicits votes for is reported in its own filings.
  for (const text of [vote, vote + " Approve the acquisition."]) {
    const { urls, result } = await collect("DEFA14A", text);
    expect([urls, result.reviews[0].disposition, result.holds], text).toEqual([[], "governance", []]);
  }
  const appointment = current("Item 5.02 Officer appointment. Item 7.01 Press release announcing appointment.");
  const check = (text: string) => collect("8-K",appointment,["5.02","7.01","9.01"],text);
  expect((await check("Officer appointment")).result.reviews[0].disposition).toBe("governance");
  expect(unreviewed((await check("Officer appointment and buyback")).result)).toEqual(NOTED);
});

it.each(["DEF 14A","DEFA14A","PRE 14A","PX14A6G"])("clears a %s by its form alone, never reading its agenda",async form=>{
  // Plan P1: a proxy or a holder's proxy argument is a meeting and its agenda. A charter change, a share increase or a
  // deal it asks holders to approve takes effect through filings the rules read on their own (Items 3.03, 2.01, 5.01).
  const proxy="SCHEDULE 14A Proxy Statement. Annual meeting. Elect nine directors. Ratify the auditor. Advisory say-on-pay.";
  for(const warning of ["","Special meeting","Charter amendment","Increase authorized shares","Mer<span>ger</span>",
    "Proxy contest","New equity incentive plan","Tender offer","Private placement"]) {
    const { urls, result } = await collect(form,proxy+" "+warning);
    expect([urls,result.reviews[0].disposition,result.holds],warning).toEqual([[],"governance",[]]);
  }
});

it.each(["S-8","S-3ASR","EFFECT","CERT","8-A12B"])("clears a %s registration by its form alone",async form=>{
  // Plan P1: a registration or listing certification makes securities available; it issues none itself.
  const { urls, result } = await collect(form,"Form S-8 employee benefit plan. New shares. Proposed merger.");
  expect([urls,result.reviews[0].disposition,result.holds]).toEqual([[],"registration",[]]);
});

it.each(["S-8 POS"])("requires affirmative deregistration for %s",async form=>{
  const notice="Form S-8 employee benefit plan. Deregistering all remaining shares. No additional securities.";
  expect((await collect(form,notice)).result.reviews[0].disposition).toBe("registration");
  for(const t of ["Form S-4 is effective","Form S-8 employee benefit plan",notice+" Offering of common stock",
    notice+" New shares",notice+" Share issuance",notice+" Proposed merger"])
    expect(unreviewed((await collect(form,t)).result)).toEqual(NOTED);
});

it.each(["8-K","8-K/A"])("clears an original %s officer notice by rule and screens an amendment's entire text",async form=>{
  const body=current("Item 5.02 The board appointed an officer.").replace("FORM 8-K","FORM "+form)
    .replace('<a href="press.htm">99.1</a>',"104 Cover page");
  const inspect=(extra:string)=>collect(form,body.replace("SIGNATURES",extra+" SIGNATURES"),["5.02","9.01"]);
  expect((await inspect("")).result.reviews[0].disposition).toBe("governance");
  for(const extra of ["Debt issuance","Issued common stock","Exhibit 99.1","Share repurchase","Convertible notes",
    "Special dividend","Sale of business","Pending transaction","Item 2.03","Capital update"]) {
    const { urls, result } = await inspect(extra);
    // Plan P1: an original 8-K with Item 5.02 alone (and its 9.01 exhibit) clears by its items, unread. A capital
    // change it mentions is reported under its own item, which the rules read (2.03, 3.02, 2.01, 8.01).
    if (form==="8-K") expect([urls,result.reviews[0].disposition],extra).toEqual([[],"governance"]);
    else expect(unreviewed(result),extra).toEqual(WITHHELD);
  }
});

it.each([[],["7.01"],["8.01"]])("keeps Item 2.02 off the model and notes mixed releases (%j)",async(...extra)=>{
  // The filing items decide whether to retain the last statements. No exhibit
  // or guidance language is allowed to update them or prove reconciliation.
  // A release with Item 7.01 is still a release (decision D5); one with another item is a filing no rule covers: the
  // generic note (D6), never cleared.
  const items=["2.02",...extra.flat(),"9.01"];
  const release=!extra.flat().includes("8.01");
  const body=current("Item 2.02 Quarterly financial results."+extra.flat().map(item=>" Item "+item+" Release.").join(""));
  const press=(text:string)=>collect("8-K",body,items,"Fourth quarter financial results for the fiscal year."+text);
  const {activity,documents,urls,result}=await press("");
  const disposition = "filed-basis";
  expect(result.reviews[0]).toMatchObject({ disposition, sources: [], periodicAccession: null });
  expect(result.reviews[0].note).toMatch(release ? /^Results announcement only \(8-K items / : /^Filing not yet reviewed \(8-K items /);
  expect(result.holds).toEqual([]);
  // Nothing is fetched or kept for an automatic decision.
  expect(urls).toEqual([]);
  expect(documents).toEqual([]);
  // With its own same-day 10-Q a release is superseded by that report (plan P2); a mixed filing keeps the generic note.
  const target={cik,accession:"0000019617-26-654322",form:"10-Q",filed:day,accepted,period:"2026-10-31"};
  activity.changes[0].reports=[{target,review:"not-requested"}];
  activity.changes[0].periodic={count:1,example:target.accession};
  if (release) expect(reviewTransactions(activity,documents)).toMatchObject({ holds: [], filedBasis: [],
    reviews: [{ disposition: "reconciled", periodicAccession: target.accession, sources: [] }] });
  else expect(unreviewed(reviewTransactions(activity,documents))).toEqual(NOTED);
  for(const signal of [" We expect diluted EPS of $5.10 to $5.20 next fiscal year.",
    " We placed $500 million of Senior Notes1 with institutional investors."," We closed a $300 million term-loan facility.",
    " We raised US$500 million in a private sale."," We expect dilu<!-- break -->ted EPS of $5.10."])
    expect((await press(signal)).result.reviews[0].disposition,signal).toBe(disposition);
});

it("distinguishes existing exchange listings and historical agreements from new debt and attachments",async()=>{
  // Plan P1: an original officer notice (Item 5.02 alone) clears by its items, unread, whatever it says. The screen
  // below now reads only amendments, which must also state no money, share or pay wording at all (amendedTerms).
  const cover="Securities registered pursuant to Section 12(b) of the Act. 4.500% Senior Notes due 2031 EX31 The NASDAQ Stock Market LLC Indicate by check mark";
  const old="The agreement was filed with the Securities and Exchange Commission as Exhibit 10.2 with the Company’s Form 8-K filed on December 23, 2025.";
  const amend=(html:string)=>html.replace("FORM 8-K","FORM 8-K/A");
  const inspect=(text:string,form="8-K/A")=>collect(form,amend(current(cover+" Item 5.02 The board appointed a director. "+text)
    .replace('Item 9.01 <a href="press.htm">99.1</a>',"")),["5.02"]);
  expect((await inspect(old)).result.reviews[0].disposition).toBe("governance");
  for(const conflict of ["New senior notes",old.replace("2025","2026"),old+" Exhibit 10.3","Issued debt",
    old+" Merger",old+' <a href="press.htm">Agreement</a>',
    // Signals the screen used to miss, in the text or as rendered.
    "We placed $500 million of Senior Notes1.","We placed a new unsecured note due 2033.","We closed a $300 million term-loan facility.",
    "We raised US$500 million.","We will borrow $100 million.","Shares is<span>sued</span> to the director.",
    "Shares is<!-- -->sued to the director.","A quarterly divi<b>dend</b>."]) {
    expect(unreviewed((await inspect(conflict)).result),conflict).toEqual(WITHHELD);
    const original=await inspect(conflict,"8-K");
    expect([original.urls,original.result.reviews[0].disposition],conflict).toEqual([[],"governance"]);
  }
  // A listed note on the cover is not a new issue: senior or not, with its
  // ticker in an adjacent span, and with hidden XBRL whose closing tag has a space.
  const listing=(text:string)=>collect("8-K/A",amend(current(text+" Item 5.02 The board appointed a director. "+old)
    .replace('Item 9.01 <a href="press.htm">99.1</a>',"")),["5.02"]);
  // A biography that names an equity desk is not a share grant, but an amendment names no equity at all.
  expect(unreviewed((await listing(cover+" He co-led the equity research department of a bank listed on the New York Stock Exchange."))
    .result)).toEqual(WITHHELD);
  expect((await listing(cover+" He co-led the research department of a bank listed on the New York Stock Exchange."))
    .result.reviews[0].disposition).toBe("governance");
  for(const text of [cover.replace("Senior Notes","Notes"),
    cover.replace("2031 EX31","<span>2031</span><span>EX31</span>"),
    cover+' <ix:header><ix:hidden>Secured notes</ix:hidden></ix:header >'])
    expect((await listing(text)).result.reviews[0].disposition,text).toBe("governance");
  // With the listing exempt, the appointment's own text must still hold a share issue, whatever the punctuation.
  const adjacent=cover.replace("2031 EX31","<span>2031</span><span>EX31</span>");
  for(const issue of [" In connection with the appointment, 2,000,000 shares of common stock were issued.",
    " The Company is<span>sued</span>, as a signing bonus, 2,000,000 shares of common stock to the director.",
    " The Company issues 2,000,000 shares to the director."," 2,000,000 shares were issued; the director joins the board."])
    for(const text of [adjacent,cover])
      expect(unreviewed((await listing(text+issue)).result),issue).toEqual(WITHHELD);
  // Any share count or equity grant in the items holds, whatever the verb or markup.
  const appointment=(text:string,grant:string)=>collect("8-K/A",amend(current(text+" Item 5.02 The board appointed a director."+grant+" "+old)
    .replace('Item 9.01 <a href="press.htm">99.1</a>',"")),["5.02"]);
  for(const grant of [" The director was granted 2,000,000 shares of common stock."," She will receive 50,000 restricted stock units.",
    " Two million shares were allotted to him."," He received 1.5 million options."," Shares awarded to the director vest in 2027.",
    " He will receive an initial grant of restricted stock units."," She was awarded options to purchase common stock.",
    " He receives 2,0<span>00,000</span> shares."," The director was gr<b>anted</b> stock options."])
    for(const text of [adjacent,cover])
      expect(unreviewed((await appointment(text,grant)).result),grant).toEqual(WITHHELD);
  // An amendment that names a salary, an equity desk or an award holds; a share count on the cover alone does not.
  for(const text of [" He will receive an annual base salary."," He served 12 years in the equity research department.",
    " She was awarded an MBA in 2019 and later joined the New York Stock Exchange."])
    expect(unreviewed((await appointment(cover,text)).result),text).toEqual(WITHHELD);
  expect((await appointment(cover.replace("Indicate","Common Stock 1,000 shares outstanding. Indicate"),""))
    .result.reviews[0].disposition).toBe("governance");
});

it("clears a governance-only 8-K/A on its evidence, withholds rejected officer amendments and notes uncovered amendments",async()=>{
  // An 8-K/A clears only as governance, by its items alone for vote results, blackout notices and nomination deadlines
  // (5.04, 5.07, 5.08, with 9.01), or on the evidence screen for an officer or director change under Item 5.02 that
  // states no money, share count or pay. Any other amendment no rule covers takes the generic note on the filed
  // statements (owner decision D6, Dec 17 2026); one listing a tripwire item withholds its issuer under its own form,
  // never the release (owner decision D1).
  const officer=current("Item 5.02 The board appointed an officer.").replace("FORM 8-K","FORM 8-K/A")
    .replace('<a href="press.htm">99.1</a>',"104 Cover page");
  const cleared=(await collect("8-K/A",officer,["5.02","9.01"])).result;
  expect(cleared.reviews[0].disposition).toBe("governance");
  expect([cleared.holds,cleared.site,cleared.pending,cleared.filedBasis]).toEqual([[],[],[],[]]);
  const noted=(result: Review)=>{
    expect([result.site,result.pending]).toEqual([[],[]]);
    expect(result.reviews[0].note).toMatch(/^Filing not yet reviewed \(8-K\/A items /);
    return result.filedBasis.map(p=>[p.ticker,p.event.form,p.event.accession]);
  };
  const amended=[["JPM","8-K/A","0000019617-26-654321"]];
  const withheld=(result: Review)=>{
    expect([result.site,result.filedBasis,result.reviews[0].disposition]).toEqual([[],[],"unresolved"]);
    return result.pending.map(p=>[p.ticker,p.event.form,p.event.accession]);
  };
  // A 5.02 amendment the screen rejects.
  expect(withheld((await collect("8-K/A",officer.replace("SIGNATURES","Debt issuance SIGNATURES"),["5.02","9.01"])).result)).toEqual(amended);
  // Regression: an amended officer notice that pays or grants cleared as governance. Any amount of money, share count
  // or pay wording now fails an amendment's screen, so the issuer is withheld.
  for(const terms of ["The company will pay the director a $4,000,000 signing bonus.",
    "The director will receive ten million common shares.","The director will receive four million dollars.",
    "Her annual salary is unchanged.","He was granted restricted units.",
    // Regression (review of 87be13f0): a currency code, a bare amount with a pay period and benefits without an amount
    // each cleared an amendment as governance.
    "The officer will receive CAD 200,000 annually.","The officer will receive a cash stipend of 200,000 per year.",
    "The director will receive a pension and relocation benefits.","The officer will receive SEK 900 000 a year.",
    "The officer will receive 200000 per annum.","The officer will receive two hundred thousand each year.",
    "The officer is entitled to a car allowance.","She will remain under her offer letter.",
    "an annualized rate of 500000","500 a day","500 per diem","50000 biweekly",
    "deferred 401(k) matching","medical and dental coverage"])
    expect(withheld((await collect("8-K/A",officer.replace("SIGNATURES",terms+" SIGNATURES"),["5.02","9.01"])).result),terms).toEqual(amended);
  // A biography, the annual meeting and a lower-case word that spells a currency code do not hold on their own.
  for(const text of ["She will stand for election at the 2027 annual meeting.","He served on the board for 12 years.",
    "We try to keep the board independent."]){
    const result=(await collect("8-K/A",officer.replace("SIGNATURES",text+" SIGNATURES"),["5.02","9.01"])).result;
    expect([result.reviews[0].disposition,result.pending,result.filedBasis],text).toEqual(["governance",[],[]]);
  }
  // Governance-only amendments (vote results, e.g. the say-on-pay frequency decision) publish like the original.
  for(const items of [["5.07"],["5.07","9.01"],["5.04"],["5.08"]]){
    const notice=current(items.map(item=>"Item "+item+" Amended disclosure.").join(" ")).replace("FORM 8-K","FORM 8-K/A");
    const result=(await collect("8-K/A",notice,items)).result;
    expect([result.reviews[0].disposition,result.site,result.pending],items.join()).toEqual(["governance",[],[]]);
  }
  // Any other item, routine on an original 8-K or not, including an earnings release, or vote results mixed with another item.
  for(const items of [["1.01","9.01"],["2.02","9.01"],["5.02","8.01","9.01"],["5.07","8.01"],["7.01","9.01"],["8.01","9.01"]]){
    const notice=current(items.map(item=>"Item "+item+" Amended disclosure.").join(" ")).replace("FORM 8-K","FORM 8-K/A");
    expect(noted((await collect("8-K/A",notice,items)).result),items.join()).toEqual(amended);
  }
  // A tripwire item withholds the issuer in an amendment as in an original, whatever else it lists.
  for(const items of [["2.01","9.01"],["3.02","5.02"],["4.02"]]){
    const notice=current(items.map(item=>"Item "+item+" Amended disclosure.").join(" ")).replace("FORM 8-K","FORM 8-K/A");
    const result=(await collect("8-K/A",notice,items)).result;
    expect([result.site,result.filedBasis,result.pending.map(p=>[p.ticker,p.event.form])],items.join()).toEqual([[],[],[["JPM","8-K/A"]]]);
  }
  // The originals: vote results clear on their items, and an 8.01 takes the generic note.
  expect((await collect("8-K",current("Item 5.07 Vote results."),["5.07"])).result.reviews[0].disposition).toBe("governance");
  expect(unreviewed((await collect("8-K",current("Item 8.01 Amended disclosure."),["8.01","9.01"])).result)).toEqual(NOTED);
});

// Plan P1: a Schedule 13D or a Form 25 is read from its own structured XML (primary_doc.xml), never its rendered view.
async function structuredFiling(form: string, xml: string, listed = "xslSCHEDULE13D_X02/primary_doc.xml", party?: "subject" | "filer") {
  const event = { cik, accession, filed:day, accepted, period:"", form, items:[], classification:"other", ...(party ? { holder: party } : {}) };
  const activity = Activity.parse({ schema:2, previous:"2026-12-11", session:"2026-12-18",
    sampled:"2026-12-18T23:00:00.000Z", expected, checked:expected, interrupted:false, failures:[],
    digest:"a".repeat(64), changes:[{ symbol:"JPM", periodic:none, deferred:none, reports:[],
      events:{ count:1, example:accession }, queue:[event] }] });
  const recent = { accessionNumber:[accession], form:[form], filingDate:[day], acceptanceDateTime:[accepted],
    reportDate:[""], items:[""], primaryDocument:[listed],
    ...(party ? { fileNumber:[party === "subject" ? "005-12345" : ""] } : {}) };
  const urls: string[] = [];
  const documents = await collectEventEvidence(activity, {
    async getJson<T>() { return { cik, filings: { recent, files:[] } } as T; },
    async getText(url: string) { urls.push(url); expect(url).toBe(folder + "primary_doc.xml"); return xml; },
  });
  const replay = EventEvidence.parse(JSON.parse(JSON.stringify(documents)));
  return { urls, review: reviewTransactions(activity, replay) };
}
const holder = (form: string, subject: string, filer: string, person = filer) =>
  `<?xml version="1.0" encoding="UTF-8"?><sch:edgarSubmission xmlns:sch="http://www.sec.gov/edgar/schedule13D">
  <sch:headerData><sch:submissionType>${form}</sch:submissionType><sch:filerInfo><sch:filer><sch:filerCredentials>
  <sch:cik>${filer}</sch:cik></sch:filerCredentials></sch:filer></sch:filerInfo></sch:headerData><sch:formData>
  <sch:coverPageHeader><sch:issuerInfo><sch:issuerCIK>${subject}</sch:issuerCIK></sch:issuerInfo></sch:coverPageHeader>
  <sch:reportingPersons><sch:reportingPersonInfo><sch:reportingPersonCIK>${person}</sch:reportingPersonCIK>
  </sch:reportingPersonInfo></sch:reportingPersons></sch:formData></sch:edgarSubmission>`;
const removal = (security: string, issuer = cik) => `<?xml version="1.0"?>
<notificationOfRemoval><schemaVersion>X0203</schemaVersion><exchange><cik>0000876661</cik></exchange>
<issuer><cik>${issuer}</cik><entityName>Issuer</entityName></issuer>
<descriptionClassSecurity>${security}</descriptionClassSecurity></notificationOfRemoval>`;

it.each(["SCHEDULE 13D","SCHEDULE 13D/A"])("clears a %s about the issuer and withholds one the issuer files",async form=>{
  const other = "0001234567";
  const subject = await structuredFiling(form, holder(form, cik, other));
  expect([subject.urls, subject.review.reviews[0].disposition, subject.review.holds])
    .toEqual([[folder + "primary_doc.xml"], "historical", []]);
  // The issuer reports its own stake in another company (IP's 13D on DS Smith, Dec 2026; BA's in December's archive).
  for (const xml of [holder(form, cik, other, `<x>${cik}</x>${other}`),
    holder(form, cik, other).replace("</sch:headerData>", "<coFiler><cik>19617</cik></coFiler></sch:headerData>"),
    holder(form, cik, other).replace("</sch:headerData>", "<coFiler><cik><x>19617</x></cik></coFiler></sch:headerData>"),
    holder(form, other, cik), holder(form, cik, cik), holder(form, cik, other, cik),
    holder(form === "SCHEDULE 13D" ? "SCHEDULE 13D/A" : "SCHEDULE 13D", cik, other), holder(form, cik, "51434"),
    holder(form, cik, other).replace("</sch:issuerInfo>", `<sch:issuerCIK>${other}</sch:issuerCIK></sch:issuerInfo>`),
    holder(form, cik, other).replace("edgarSubmission", "otherSubmission"), "<html>Schedule 13D</html>"]) {
    const { review } = await structuredFiling(form, xml);
    expect([review.reviews[0].disposition, review.holds], xml)
      .toEqual(["unresolved", [expect.stringMatching(/\): withholds JPM$/)]]);
  }
});

it.each(["25-NSE","25"])("clears a %s for a class other than the common stock",async form=>{
  for (const security of ["1.900% Notes due 2026","Guarantor of 0.318% Notes due 2026",
    "Depositary Shares, each representing a 1/40th interest in a share of Fixed-to-Floating Rate Perpetual Non-Cumulative Preferred Stock, Series E"]) {
    const { urls, review } = await structuredFiling(form, removal(security), "xslF25X02/primary_doc.xml");
    // Depositary shares for a preferred series name "Preferred" and no common stock: the KEY Series E removal.
    expect([urls, review.reviews[0].disposition, review.holds], security).toEqual([[folder + "primary_doc.xml"], "registration", []]);
  }
  for (const xml of [removal("<span>Common Stock and </span>5.00% Notes due 2027"),
    removal("5.00% Notes due 2027<!-- -->Warrants"), removal("5.00% Notes due 2027<!-- -->Common"),
    removal("5.00% Notes due 2027", `<x>123</x>${cik}`), removal("Common Stock, par value $0.01"), removal("Ordinary Shares"), removal("Units"),
    removal("Warrants to purchase common stock"), removal("Notes convertible into Common Stock"),
    removal("Shares of Beneficial Interest"), removal("1.900% Notes due 2026", "0000000001"),
    removal("1.900% Notes due 2026").replace("</descriptionClassSecurity>", "</descriptionClassSecurity><descriptionClassSecurity>Common Stock</descriptionClassSecurity>"),
    removal("Class A shares")]) {
    const { review } = await structuredFiling(form, xml, "xslF25X02/primary_doc.xml");
    expect([review.reviews[0].disposition, review.holds], xml)
      .toEqual(["unresolved", [expect.stringMatching(/\): withholds JPM$/)]]);
  }
});

// Review of bd9f9a51: the XML was matched as text, so three ambiguous filings cleared. A Form 25 naming two classes, one
// of them equity; a common stock spelled with a character reference beside convertible notes; and a 13D naming the
// issuer as a reporting person in a tag the pattern did not expect. Each is now parsed and withholds.
it("withholds a Form 25 that names a second class or an encoded common stock", async () => {
  for (const security of ["Class A Shares and Series A Preferred Stock", "1.25% Convertible Senior Notes due 2028 and Comm&#111;n Stock",
    "1.25% Convertible Senior Notes due 2028; Comm&#x6F;n Stock", "Comm&#111;n Stock", "Ordin&#97;ry Shares",
    "4.250% Notes due 2026 &amp; 5.000% Notes due 2031", "Series A Preferred Stock and Series B Preferred Stock"]) {
    const { review } = await structuredFiling("25-NSE", removal(security), "xslF25X02/primary_doc.xml");
    expect([review.reviews[0].disposition, review.holds], security).toEqual(["unresolved", [expect.stringMatching(/\): withholds JPM$/)]]);
  }
  // The second description in a CDATA section, or the issuer's CIK as a character reference, is still read.
  for (const xml of [removal("1.25% Convertible Senior Notes due 2028").replace("</notificationOfRemoval>",
    "<descriptionClassSecurity><![CDATA[Common Stock]]></descriptionClassSecurity></notificationOfRemoval>"),
  removal("1.25% Convertible Senior Notes due 2028", "&#48;000000001")]) {
    const { review } = await structuredFiling("25-NSE", xml, "xslF25X02/primary_doc.xml");
    expect(review.reviews[0].disposition, xml).toBe("unresolved");
  }
  // Notes alone, encoded or not, still clear: the parser decodes, it does not refuse.
  for (const security of ["1.25% Convertible Senior Notes due 2028", "1.900% N&#111;tes due 2026"]) {
    const { review } = await structuredFiling("25-NSE", removal(security), "xslF25X02/primary_doc.xml");
    expect(review.reviews[0].disposition, security).toBe("registration");
  }
});

it("withholds a Schedule 13D that names the issuer as a party in any well-formed tag, or leaves a party unnamed", async () => {
  const other = "0001234567";
  const form = "SCHEDULE 13D";
  const named = (tag: string) => holder(form, cik, other).replace(
    "<sch:reportingPersonCIK>" + other + "</sch:reportingPersonCIK>", tag);
  for (const xml of [
    named(`<sch:reportingPersonCIK >${cik}</sch:reportingPersonCIK>`),
    named(`<sch:reportingPersonCIK\n  xml:lang="en">${cik}</sch:reportingPersonCIK >`),
    named(`<x:reportingPersonCIK xmlns:x="http://www.sec.gov/edgar/schedule13D">${cik}</x:reportingPersonCIK>`),
    named(`<sch:reportingPersonCIK>&#48;${cik.slice(1)}</sch:reportingPersonCIK>`),
    // A second reporting person who is the issuer.
    holder(form, cik, other).replace("</sch:reportingPersons>",
      `<sch:reportingPersonInfo><sch:reportingPersonCIK>${cik}</sch:reportingPersonCIK></sch:reportingPersonInfo></sch:reportingPersons>`),
    // A reporting person without a CIK: the parties are incomplete.
    named("<sch:reportingPersonNoCIK>Y</sch:reportingPersonNoCIK>"),
    // Not well-formed, or declaring a document type: never read.
    holder(form, cik, other).replace("</sch:formData>", ""),
    holder(form, cik, other).replace('<?xml version="1.0" encoding="UTF-8"?>', '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "0001234567">]>'),
  ]) {
    const { review } = await structuredFiling(form, xml);
    expect([review.reviews[0].disposition, review.holds], xml).toEqual(["unresolved", [expect.stringMatching(/\): withholds JPM$/)]]);
  }
  // The same document in the default namespace, with attributes and spacing, still clears.
  const plain = holder(form, cik, other).replaceAll("sch:", "").replace('xmlns:sch=', 'xmlns=').replace("<reportingPersonCIK>", '<reportingPersonCIK  xml:lang="en" >');
  expect((await structuredFiling(form, plain)).review.reviews[0].disposition).toBe("historical");
  // The SEC listing it under the issuer as its filer (fix 3, holder) withholds whatever the document says.
  expect((await structuredFiling(form, holder(form, cik, other), undefined, "subject")).review.reviews[0].disposition).toBe("historical");
  expect((await structuredFiling(form, holder(form, cik, other), undefined, "filer")).review.reviews[0].disposition).toBe("unresolved");
});

it.each([["15-12B","deregistration (Form 15)"],["15-12G","deregistration (Form 15)"],["15-15D","deregistration (Form 15)"],
  ["OTHER","unrecognised SEC form"],["OTHER/A","unrecognised SEC form"]])(
  "withholds a %s by rule without reading it",async(form,rule)=>{
  const { urls, result } = await collect(form, "Notes due 2026. No common stock.");
  expect([urls, result.reviews[0].disposition, result.holds])
    .toEqual([[], "unresolved", [expect.stringContaining(": withholds JPM by rule (" + rule + ")")]]);
});
