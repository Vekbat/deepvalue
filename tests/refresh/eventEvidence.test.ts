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

it.each([[],["7.01"],["8.01"]])("keeps Item 2.02 off the model and holds mixed releases (%j)",async(...extra)=>{
  // The filing items decide whether to retain the last statements. No exhibit
  // or guidance language is allowed to update them or prove reconciliation.
  const items=["2.02",...extra.flat(),"9.01"];
  const body=current("Item 2.02 Quarterly financial results."+extra.flat().map(item=>" Item "+item+" Release.").join(""));
  const press=(text:string)=>collect("8-K",body,items,"Fourth quarter financial results for the fiscal year."+text);
  const {activity,documents,urls,result}=await press("");
  const disposition = extra.length ? "unresolved" : "filed-basis";
  expect(result.reviews[0]).toMatchObject({ disposition, sources: [], periodicAccession: null });
  expect(result.holds).toHaveLength(extra.length ? 1 : 0);
  // Nothing is fetched or kept for an automatic decision.
  expect(urls).toEqual([]);
  expect(documents).toEqual([]);
  // Paired with a sole same-day 10-Q, it still holds.
  const target={cik,accession:"0000019617-26-654322",form:"10-Q",filed:day,accepted,period:"2026-10-31"};
  activity.changes[0].reports=[{target,review:"not-requested"}];
  activity.changes[0].periodic={count:1,example:target.accession};
  expect(reviewTransactions(activity,documents).holds).toHaveLength(1);
  for(const signal of [" We expect diluted EPS of $5.10 to $5.20 next fiscal year.",
    " We placed $500 million of Senior Notes1 with institutional investors."," We closed a $300 million term-loan facility.",
    " We raised US$500 million in a private sale."," We expect dilu<!-- break -->ted EPS of $5.10."])
    expect((await press(signal)).result.reviews[0].disposition,signal).toBe(disposition);
});

it("distinguishes existing exchange listings and historical agreements from new debt and attachments",async()=>{
  const cover="Securities registered pursuant to Section 12(b) of the Act. 4.500% Senior Notes due 2031 EX31 The NASDAQ Stock Market LLC Indicate by check mark";
  const old="The agreement was filed with the Securities and Exchange Commission as Exhibit 10.2 with the Company’s Form 8-K filed on December 23, 2025.";
  const inspect=(text:string)=>collect("8-K",current(cover+" Item 5.02 The board appointed a director. "+text)
    .replace('Item 9.01 <a href="press.htm">99.1</a>',""),["5.02"]);
  expect((await inspect(old)).result.reviews[0].disposition).toBe("governance");
  for(const conflict of ["New senior notes",old.replace("2025","2026"),old+" Exhibit 10.3","Issued debt",
    old+" Merger",old+' <a href="press.htm">Agreement</a>',
    // Signals the screen used to miss, in the text or as rendered.
    "We placed $500 million of Senior Notes1.","We placed a new unsecured note due 2033.","We closed a $300 million term-loan facility.",
    "We raised US$500 million.","We will borrow $100 million.","Shares is<span>sued</span> to the director.",
    "Shares is<!-- -->sued to the director.","A quarterly divi<b>dend</b>."])
    expect((await inspect(conflict)).result.holds,conflict).toHaveLength(1);
  // A listed note on the cover is not a new issue: senior or not, with its
  // ticker in an adjacent span, and with hidden XBRL whose closing tag has a space.
  const listing=(text:string)=>collect("8-K",current(text+" Item 5.02 The board appointed a director. "+old)
    .replace('Item 9.01 <a href="press.htm">99.1</a>',""),["5.02"]);
  // A biography that names a stock exchange or an equity desk is not a share grant.
  expect((await listing(cover+" He co-led the equity research department of a bank listed on the New York Stock Exchange."))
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
      expect((await listing(text+issue)).result.holds,issue).toHaveLength(1);
  // Any share count or equity grant in the items holds, whatever the verb or markup.
  const appointment=(text:string,grant:string)=>collect("8-K",current(text+" Item 5.02 The board appointed a director."+grant+" "+old)
    .replace('Item 9.01 <a href="press.htm">99.1</a>',""),["5.02"]);
  for(const grant of [" The director was granted 2,000,000 shares of common stock."," She will receive 50,000 restricted stock units.",
    " Two million shares were allotted to him."," He received 1.5 million options."," Shares awarded to the director vest in 2027.",
    " He will receive an initial grant of restricted stock units."," She was awarded options to purchase common stock.",
    " He receives 2,0<span>00,000</span> shares."," The director was gr<b>anted</b> stock options."])
    for(const text of [adjacent,cover])
      expect((await appointment(text,grant)).result.holds,grant).toHaveLength(1);
  // A salary, a biography or a share count on the cover alone stays governance.
  for(const text of [" He will receive an annual base salary."," He served 12 years in the equity research department.",
    " She was awarded an MBA in 2019 and later joined the New York Stock Exchange."])
    expect((await appointment(cover,text)).result.reviews[0].disposition,text).toBe("governance");
  expect((await appointment(cover.replace("Indicate","Common Stock 1,000 shares outstanding. Indicate"),""))
    .result.reviews[0].disposition).toBe("governance");
});

it("clears a governance-only 8-K/A on its evidence and withholds only its issuer for any other unresolved amendment",async()=>{
  // Policy (Dec 16 2026, docs/market-refresh.md): an 8-K/A clears only as governance, by its items alone for vote
  // results, blackout notices and nomination deadlines (5.04, 5.07, 5.08, with 9.01), or on the evidence screen for an
  // officer or director change under Item 5.02 that states no money, share count or pay. Every other amendment left
  // unresolved withholds its issuer under its own form, as its original would, never the release (owner decision D1,
  // Dec 17 2026).
  const officer=current("Item 5.02 The board appointed an officer.").replace("FORM 8-K","FORM 8-K/A")
    .replace('<a href="press.htm">99.1</a>',"104 Cover page");
  const cleared=(await collect("8-K/A",officer,["5.02","9.01"])).result;
  expect(cleared.reviews[0].disposition).toBe("governance");
  expect([cleared.holds,cleared.site,cleared.pending]).toEqual([[],[],[]]);
  const site=(result: ReturnType<typeof reviewTransactions>)=>{
    expect(result.site).toEqual([]);
    return result.pending.map(p=>[p.ticker,p.event.form,p.event.accession]);
  };
  const held=[["JPM","8-K/A","0000019617-26-654321"]];
  // A 5.02 amendment the screen rejects.
  expect(site((await collect("8-K/A",officer.replace("SIGNATURES","Debt issuance SIGNATURES"),["5.02","9.01"])).result)).toEqual(held);
  // Regression: an amended officer notice that pays or grants cleared as governance. Any amount of money, share count
  // or pay wording now fails an amendment's screen, so it withholds its issuer.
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
    expect(site((await collect("8-K/A",officer.replace("SIGNATURES",terms+" SIGNATURES"),["5.02","9.01"])).result),terms).toEqual(held);
  // A biography, the annual meeting and a lower-case word that spells a currency code do not hold on their own.
  for(const text of ["She will stand for election at the 2027 annual meeting.","He served on the board for 12 years.",
    "We try to keep the board independent."]){
    const amended=(await collect("8-K/A",officer.replace("SIGNATURES",text+" SIGNATURES"),["5.02","9.01"])).result;
    expect([amended.reviews[0].disposition,amended.pending],text).toEqual(["governance",[]]);
  }
  // Governance-only amendments (vote results, e.g. the say-on-pay frequency decision) publish like the original.
  for(const items of [["5.07"],["5.07","9.01"],["5.04"],["5.08"]]){
    const notice=current(items.map(item=>"Item "+item+" Amended disclosure.").join(" ")).replace("FORM 8-K","FORM 8-K/A");
    const amended=(await collect("8-K/A",notice,items)).result;
    expect([amended.reviews[0].disposition,amended.site,amended.pending],items.join()).toEqual(["governance",[],[]]);
  }
  // Any other item, routine on an original 8-K or not, including an earnings release, or vote results mixed with another item.
  for(const items of [["1.01","9.01"],["2.02","9.01"],["5.02","8.01","9.01"],["5.07","8.01"],["7.01","9.01"],["8.01","9.01"]]){
    const notice=current(items.map(item=>"Item "+item+" Amended disclosure.").join(" ")).replace("FORM 8-K","FORM 8-K/A");
    expect(site((await collect("8-K/A",notice,items)).result),items.join()).toEqual(held);
  }
  // The originals: vote results clear on their items, and an unresolved 8.01 withholds only its issuer.
  expect((await collect("8-K",current("Item 5.07 Vote results."),["5.07"])).result.reviews[0].disposition).toBe("governance");
  const original=(await collect("8-K",current("Item 8.01 Amended disclosure."),["8.01","9.01"])).result;
  expect([original.site,original.pending.map(p=>p.ticker)]).toEqual([[],["JPM"]]);
});
