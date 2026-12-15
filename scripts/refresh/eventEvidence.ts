import { z } from "zod";
import { digest, sha } from "../../src/data/contentDigest";
import { EdgarNotFoundError, type RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import { reviewedEvents, type Evidence } from "./reviewedEvents";
import { Activity } from "./secActivity";
import { inspectFilingQueue, type EventTarget } from "./submissionWindow";

// Only the private mapping step carries full documents. Replay the rules from
// those bytes, never from a claimed disposition or a matched snippet.
const filename = z.string().max(200).regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.html?$/i);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const document = z.strictObject({
  name: filename, url: z.string().max(512), body: z.string().min(1).max(1_000_000), sha256: hash,
}).refine(d => sha(d.body) === d.sha256, "SEC document digest mismatch");
const packet = z.strictObject({ eventDigest: hash, primary: document, exhibit: document.optional() });
export const EventEvidence = z.array(packet).max(2000)
  .refine(rows => new Set(rows.map(r => r.eventDigest)).size === rows.length, "Duplicate event evidence");
export type EventEvidence = z.infer<typeof EventEvidence>;
type Page = z.infer<typeof document>;
const archived = new Set(reviewedEvents.map(([symbol, accession]) => symbol + "/" + accession));
const directory = (event: EventTarget) =>
  "https://www.sec.gov/Archives/edgar/data/" + Number(event.cik) + "/" + event.accession.replaceAll("-", "") + "/";

function candidate(event: EventTarget) {
  const items=event.items.filter(x=>x!=="9.01").join(",");
  if(event.classification==="results") return event.form==="8-K" && ["2.02","2.02,7.01","2.02,8.01"].includes(items);
  if (event.classification !== "other") return false;
  if (event.form === "424B3") return event.cik === "0000019617";
  if (["DEF 14A","DEFA14A","S-8","S-8 POS","EFFECT"].includes(event.form)) return true;
  if(event.form==="8-K/A" || event.form==="8-K") return ["5.02","5.02,7.01"].includes(items) ||
    (event.form==="8-K" && ["7.01,9.01","8.01,9.01"].includes(event.items.join(",")));
  return false;
}

// Follow exactly one local HTML exhibit, never an arbitrary document link.
function releaseName(body: string) {
  const links = [...body.matchAll(/\bhref\s*=\s*["']([^"']+)["']/ig)].map(m => m[1].split("#")[0]);
  const names = new Set(links.filter(name => name && !name.endsWith(".xsd")));
  return names.size === 1 ? filename.safeParse([...names][0]).data : undefined;
}

function text(page: Page) {
  return page.body.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(style|script|ix:header)\b[^>]*>[\s\S]*?<\/\1>/ig, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);/ig, (_, n: string) => {
      const value = /^x/i.test(n) ? parseInt(n.slice(1),16) : Number(n);
      return value <= 0x10ffff ? String.fromCodePoint(value) : " ";
    }).replace(/&nbsp;/ig, " ").replace(/&amp;/ig, "&").replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ").trim();
}

function wrapped(page: Page, type: string) {
  const header = page.body.match(/^\s*<DOCUMENT>\s*<TYPE>([^\r\n<]+?)\s+<SEQUENCE>(\d+)\s+<FILENAME>(\S+)\s/i);
  return header?.[1] === type && header[3] === page.name && (type === "EX-99.1" ? +header[2] > 1 : header[2] === "1")
    && /<\/html>\s*<\/TEXT>\s*<\/DOCUMENT>\s*$/i.test(page.body);
}

// Positive template matches are insufficient when the same document identifies
// another corporate action. Keep ambiguous and mixed releases in review.
const competing = [
  /purchas|bought|buying|agreed to|\btransaction|consideration|sold|sale of|deal closed|changing hands/i,
  /merger|acqui(?:sition|r)|divest|disposition|spin[ -]?off|separation of|capital reduction/i,
  /tender offer|exchange offer|repurchas|buy[ -]?(?:back|out)|split|redemption|convertible|restructur|bankrupt/i,
  /issuance of (?:stock|shares)|issued shares|(?:equity|debt|public) offering|change (?:in|of) control|definitive agreement/i,
  /financial results|guidance|outlook|earnings|financing|special (?:cash )?dividend|stock dividend|private placement/i,
  /credit (?:agreement|facility)|asset sale|joint venture|discontinued operations|issued (?:notes|debt)|settlement agreement/i,
  /reorgani[sz]ation|liquidat(?:e|ion)|share exchange|combination agreement|distribut(?:ed|ion of) shares|warrants? to purchase/i,
];
function material(t: string) {
  // Rejoin words broken by inline tags, including "mer<span>ger</span>".
  const joined = t.replace(/\s/g, "");
  return competing.some(pattern => pattern.test(t)) ||
    /merger|acquisition|purchase|transaction|buyback|spin[‑-]?off|tenderoffer|stocksplit|changeofcontrol|capitalreduction/i.test(joined);
}

function product(t: string) {
  if (!/Rule 424\(b\)\(3\)/i.test(t) || !/registration statement/i.test(t) ||
      !/product supplement/i.test(t) || !/hypothetical/i.test(t) ||
      /million|billion|trillion|\$[\d,]{7,}/i.test(t) || !/JPMorgan Chase & Co/i.test(t) ||
      /common stock|shares|use of proceeds|proxy statement|principal amount issued/i.test(t)) return false;
  // Monthly index factsheet or preliminary terms, never proof of issuance.
  return (/index supplement to the prospectus/i.test(t.slice(0,250)) &&
      /monthlyupdatedocumentreplacesandsupersedes/i.test(t.replace(/\s/g, "")) && /the Index/i.test(t)) ||
    (/summary of the terms of the notes offered by the preliminary pricing supplement/i.test(t.slice(0,1000)) &&
      /Issuer: JPMorgan Chase Financial Company LLC Guarantor: JPMorgan Chase & Co/i.test(t) &&
      /pricing date/i.test(t) && /maturity date/i.test(t) && /notes linked to/i.test(t));
}

function quarterly(t: string) {
  if (!/quarter(?:ly)?\b/i.test(t) || !/declar|announc/i.test(t) || !/\b(?:cash|common)\b/i.test(t) ||
      /suspend|cancel|extraordinary|non.cash|in lieu/i.test(t)) return;
  const amounts = new Set([...t.matchAll(/dividend of \$(\d+\.\d{1,6}) per (?:common )?share\b/ig)].map(m => m[1]));
  const [amount] = amounts;
  // Allow the cover-page par value and this declaration alone. Even an
  // unrelated historical dollar figure requires further review.
  const remaining = t.replace(/par value \$\d+(?:\.\d+)?|\$\d+(?:\.\d+)? par value/ig, "")
    .replace(/dividend of \$\d+\.\d{1,6} per (?:common )?share\b/ig, "");
  if (amounts.size === 1 && Number(amount) > 0 &&
      !/[$€£¥]|\b(?:USD|EUR|GBP|CHF|dollars?|million|billion|trillion)\b/i.test(remaining.replace(/in U\.S\. dollars/ig,""))) return amount;
}

function paymentDates(t: string) {
  const dates = t.matchAll(/\b(?:paid|payable)(?: to (?:stock|share)holders)? on (?:[A-Za-z]+day, )?([A-Za-z]+ \d{1,2}, \d{4})/ig);
  return new Set([...dates].map(m => Date.parse(m[1] + " UTC")));
}

function conflict(t:string) {
  // An exchange-listed security on the 8-K cover is not a new issue. Keep
  // the full unmodified text for the competing and issuance checks.
  const notes=t.replace(/(Securities registered pursuant to Section 12\(b\).{1,3000}?)(?=Indicate by check mark)/i,
    cover=>cover.replace(/\d+\.\d+% Senior Notes due (?:[A-Za-z]+ )?\d{4} [A-Z0-9]+ (?:The NASDAQ Stock Market LLC|New York Stock Exchange)/gi," "));
  return material(t) || /senior notes/i.test(notes) || /offering|issuance|issuing|\bissued (?!a (?:press|news) release)|issue (?:new |additional )?(?:shares|stock|notes|debt)|dividend|transfer of|aggregate principal|credit line|capital update|share authorization|equity awards?|restricted stock|stock options?|convertible|dilut|takeover|sale agreement|capital raise|borrow(?:ing|ed)|sale of securities|debt securities/i.test(t) ||
    /offering|issuance|issuedshares|specialdividend|buyback|capitalupdate|guidance|repurchase|divestiture/i.test(t.replace(/\s/g,""));
}

// Statement captions and exhibit-index wording that every earnings release
// carries. They label accounting lines and announce nothing. Remove only
// these phrases: repurchases, dividends, issuances, guidance, acquisitions,
// borrowings, notes and every other signal still apply wherever they appear.
const captions = new RegExp([
  String.raw`\b(?:basic and )?diluted (?:net )?(?:earnings|income|loss|income \(loss\)) per (?:potential )?(?:common |ordinary )?share\b`,
  String.raw`\bdiluted EPS\b`,
  String.raw`\bper diluted (?:common )?share\b`,
  String.raw`\bper (?:common )?share\s*[-–—:]\s*diluted\b`,
  String.raw`\bweighted[- ]average (?:basic and )?dilut(?:ed|ive) (?:potential )?(?:common )?shares(?: outstanding)?\b`,
  String.raw`\bdiluted weighted[- ]average (?:common )?shares(?: outstanding)?\b`,
  String.raw`\bdiluted (?:share count|shares outstanding)\b`,
  String.raw`\bdilutive effect of (?:share|stock)-based (?:compensation|awards)\b`,
  // A statement row: "Basic $ 3.29 $ 2.75 Diluted" before its figures.
  String.raw`\bbasic(?: \$? ?\(?[\d,]+(?:\.\d+)?\)?)+ diluted\b(?= \$? ?\(?\d)`,
  String.raw`\banti-?dilutive\b`,
  String.raw`\bfinanc(?:e|ing) lease (?:payments|obligations)\b`,
  String.raw`\b(?:net cash|cash flows?) (?:(?:provided by|used in|used for|from) )?(?:\((?:provided by|used in|used for)\) )?financing activities\b`,
  String.raw`\b(?:other|non-cash investing and) financing activities\b`,
  String.raw`\bpress release issued (?:on|by)\b`,
  String.raw`\bshares issued and outstanding\b`,
].join("|"), "gi");

function missingAttachment(t:string,event:EventTarget) {
  // A prior employment agreement cited by filing date does not imply a new
  // attachment. Do not excuse undated citations, links or a current exhibit list.
  const notice=event.items.join(",")==="5.02" ? t.replace(
    /was filed with the Securities and Exchange Commission as Exhibit 10\.\d+ with the Company[’']s Form 8-K filed on ([A-Za-z]+ \d{1,2}, \d{4})/gi,
    (citation,date)=>Date.parse(date+" UTC")<Date.parse(event.filed)?" ":citation) : t;
  return /\b99\.\d|(?:press|news) release|exhibit\s+\d+\.|\b10\.\d/i.test(notice);
}

function classify(event: EventTarget, primary: Page, exhibit?: Page):
  "governance" | "product" | "declared" | "registration" | "results" | undefined {
  if (!candidate(event) || primary.url !== directory(event) + primary.name ||
      (exhibit && exhibit.url !== directory(event) + exhibit.name)) return;
  const t = text(primary);
  if (/undeclared automated tool|rate threshold exceeded/i.test(t)) return;
  if (event.form === "424B3") {
    const screened=t.replace(/notional financing cost|selected risk considerations|transaction referencing the index/ig, "")
      .replace(/not sponsored, endorsed, sold or promoted by/ig, "")
      .replace(/purchase (?:the notes|notes from you) in the secondary market/ig, "");
    if (!exhibit && wrapped(primary, event.form) && !material(screened) && product(t)) return "product";
    return;
  }
  if (event.form==="DEFA14A" || event.form==="DEF 14A") {
    if (!exhibit && wrapped(primary,event.form) && !conflict(t) && t.length<16000 && /schedule 14A/i.test(t) &&
        /annual meeting/i.test(t) && /proxy (?:materials|statement)|proxyvote\.com/i.test(t) &&
        /elect.{1,60}directors/i.test(t) && /ratif.{1,130}(?:independent registered public accounting firm|auditor)/i.test(t) &&
        !/[$€£¥]|special (?:stockholders? |shareholders? )?meeting|amend|authoriz|contest|(?:amend|modify|change) (?:the )?charter|increase|incentive plan|shareholder proposal|dissident|opposition|reincorporat|adjourn/i.test(t)) return "governance";
    return;
  }
  if (["S-8","S-8 POS","EFFECT"].includes(event.form)) {
    // Standard S-8 registrations issue shares. Require affirmative removal of
    // unsold plan shares. A bare effectiveness notice never proves this.
    if (!exhibit && wrapped(primary,event.form) && !conflict(t) && t.length<16000 &&
        /form s-8\b/i.test(t) && /employee (?:benefit|savings|stock) plan/i.test(t) &&
        /deregister(?:s|ing)? all (?:remaining|unissued) shares/i.test(t) &&
        /no additional (?:shares|securities)/i.test(t) && !/new shares|register additional|resale|proceeds/i.test(t)) return "registration";
    return;
  }
  if (!/<\/html>\s*$/i.test(primary.body) || !/form 8-K\b/i.test(t) || !/signatures?\b/i.test(t) ||
      /\b99\.(?!1\b)\d+/.test(t) || t.length > 10000 || (event.form==="8-K/A")!==/form 8-K\/A\b/i.test(t) ||
      ![...primary.body.matchAll(/name="dei:EntityCentralIndexKey"[^>]*>(\d{10})</g)].some(m => m[1] === event.cik) ||
      event.items.some(item => !t.toLowerCase().includes("item " + item)) ||
      [...t.matchAll(/\bitem (\d\.\d\d)/ig)].some(m => !event.items.includes(m[1]))) return;
  if (exhibit) {
    if(releaseName(primary.body)!==exhibit.name || !wrapped(exhibit,"EX-99.1") || !/\b99\.1\b/.test(t)) return;
  } else if (missingAttachment(t,event) ||
    /\bhref\s*=\s*["'](?!#)[^"']+/i.test(primary.body)) return;
  const release=exhibit?text(exhibit):"";
  if(/undeclared automated tool|rate threshold exceeded/i.test(release)) return;
  const full=t+" "+release;
  if(event.classification==="results") {
    // Only the subject of this form and its statement captions are allowed.
    // All the other competing signals, including guidance, remain
    // disqualifying in either document.
    if (exhibit && release.length<=60000 && /(?:financial results|earnings)/i.test(release) &&
      /(?:quarter|fiscal year)/i.test(release) &&
      !conflict(full.replace(captions," ").replace(/financial results|earnings/ig," "))) return "results";
    return;
  }
  if (material(t) || material(release) || release.length>12000) return;
  if (event.items.includes("5.02")) {
    if(conflict(full)) return;
    const role=/appoint|retir|elect|resign|leadership|officer transition|succeed|step down/i;
    if(!/director|officer|president|chair|chief|board/i.test(t)) return;
    if(event.items.includes("7.01")) {
      const notice=t.slice(t.search(/item 7\.01/i),t.search(/item 9\.01/i));
      if(!exhibit || /[$€£¥]/.test(notice+release) || notice.length>=1500 ||
        !/(?:press|news) release/i.test(notice) || !role.test(notice)) return;
    }
    const action=t.slice(t.search(/item 5\.02/i)).replace(/departure of directors.{0,180}?compensatory arrangements of certain officers/i,"");
    if((role.test(action) || /cease serving|no longer required to be designated/i.test(action)) &&
       (!exhibit || role.test(release))) return "governance";
  } else if(exhibit) {
    const amount = quarterly(t);
    const dates = paymentDates(release), disclosed = paymentDates(t);
    const [date] = dates;
    if (amount && amount === quarterly(release) && dates.size === 1 && date > Date.parse(event.filed) &&
        (!disclosed.size || (disclosed.size === 1 && disclosed.has(date)))) return "declared";
  }
}
export function reviewEventEvidence(symbol: string, event: EventTarget, evidence: EventEvidence) {
  const id = digest({ symbol, event });
  const match = evidence.find(r => r.eventDigest === id);
  if (!match) return;
  const { primary, exhibit } = match;
  const disposition = classify(event, primary, exhibit);
  if (!disposition) return;
  const sources: Evidence[] = (exhibit ? [primary, exhibit] : [primary]).map(d => [d.url, d.sha256]);
  return { disposition, sources } as const;
}

type Client = Pick<RefreshEdgarClient, "getJson" | "getText">;
export async function collectEventEvidence(input: Activity, client: Client): Promise<EventEvidence> {
  const a = Activity.parse(input);
  const result: EventEvidence = [];
  if (a.interrupted || a.failures.length || a.checked !== a.expected) return result;
  for (const { symbol, queue } of a.changes) {
    const targets = queue.filter(e => candidate(e) && !archived.has(symbol + "/" + e.accession));
    if (!targets.length) continue;
    const cik = targets[0].cik;
    const data = await client.getJson("https://data.sec.gov/submissions/CIK" + cik + ".json", 3600000);
    const { events } = inspectFilingQueue(data, cik, a.previous, a.session);
    const { filings: { recent } } = z.object({ filings: z.object({ recent: z.object({
      accessionNumber: z.array(z.string()), primaryDocument: z.array(z.string()),
    }) }) }).parse(data);
    for (const event of targets) {
      const at = recent.accessionNumber.indexOf(event.accession);
      const name = filename.safeParse(recent.primaryDocument[at]);
      if (!name.success || !events.some(e => e.accession === event.accession && digest(e) === digest(event))) continue;
      const load = async (name: string) => {
        const url = directory(event) + name;
        try {
          const body = await client.getText(url, 86400000);
          return document.safeParse({ name, url, body, sha256: sha(body) }).data;
        } catch (error) {
          if (error instanceof EdgarNotFoundError) return;
          throw error; // Respect provider outages and throttling.
        }
      };
      const primary = await load(name.data);
      if (!primary) continue;
      const link = event.form.startsWith("8-K") ? releaseName(primary.body) : undefined;
      const exhibit = link ? await load(link) : undefined;
      if (classify(event, primary, exhibit)) result.push({ eventDigest: digest({ symbol, event }), primary, exhibit });
    }
  }
  return EventEvidence.parse(result);
}
