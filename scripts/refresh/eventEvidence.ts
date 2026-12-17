import { z } from "zod";
import { digest, sha } from "../../src/data/contentDigest";
import { EdgarNotFoundError, type RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import { reviewedEvents, type Evidence } from "./reviewedEvents";
import { Activity } from "./secActivity";
import { inspectFilingQueue, type EventTarget } from "./submissionWindow";
import { filingRoute } from "../../src/data/universe/filingRules";

// Only the private mapping step carries full documents. Replay the rules from
// those bytes, never from a claimed disposition or a matched snippet.
const filename = z.string().max(200).regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.html?$/i);
// A structured form's own XML (Schedule 13D, Form 25), never its rendered view (xsl…/primary_doc.xml).
const XML = "primary_doc.xml";
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const document = z.strictObject({
  name: z.union([filename, z.literal(XML)]), url: z.string().max(512), body: z.string().min(1).max(1_000_000), sha256: hash,
}).refine(d => sha(d.body) === d.sha256, "SEC document digest mismatch");
const packet = z.strictObject({ eventDigest: hash, primary: document, exhibit: document.optional() });
export const EventEvidence = z.array(packet).max(2000)
  .refine(rows => new Set(rows.map(r => r.eventDigest)).size === rows.length, "Duplicate event evidence");
export type EventEvidence = z.infer<typeof EventEvidence>;
type Page = z.infer<typeof document>;
const archived = new Set(reviewedEvents.map(([symbol, accession]) => symbol + "/" + accession));
const directory = (event: EventTarget) =>
  "https://www.sec.gov/Archives/edgar/data/" + Number(event.cik) + "/" + event.accession.replaceAll("-", "") + "/";

// Only a filing whose standing rule a document can settle is fetched (src/data/universe/filingRules.ts): never one a
// rule already clears or withholds, and never an earnings release.
function candidate(event: EventTarget) {
  const items=event.items.filter(x=>x!=="9.01").join(",");
  const route=filingRoute(event).kind;
  if (route !== "document" && route !== "review") return false;
  // Earnings releases are never fetched. Their item codes and the issuer's
  // periodic filings in the window route them (transactionReview.ts). Word
  // lists missed guidance, issuance and debt in releases, so exhibit wording
  // must never clear or reconcile one.
  if (event.classification !== "other") return false;
  if (structured(event)) return true;
  if (event.form === "424B3") return event.cik === "0000019617";
  if (event.form === "S-8 POS") return true;
  if(event.form==="8-K/A" || event.form==="8-K") return ["5.02","5.02,7.01"].includes(items) ||
    (event.form==="8-K" && ["7.01,9.01","8.01,9.01"].includes(event.items.join(",")));
  return false;
}
/** A Schedule 13D or a Form 25 removal: its structured XML names the parties or the class (holderSubject, otherClass). */
const structured = (event: EventTarget) => /^(?:SCHEDULE 13D|25|25-NSE)(?:\/A)?$/.test(event.form);

// A structured Schedule 13D (EDGAR schema X02xx) about the issuer: the issuer is its one subject, and neither the filer
// nor any reporting person. When the issuer itself files, it reports its own stake in another company: a holding,
// perhaps an acquisition, that the filed statements may not show, so that filing withholds by rule.
function holderSubject(event: EventTarget, body: string) {
  const values = (tag: string) => [...body.matchAll(new RegExp("<(?:\\w+:)?" + tag + ">\\s*([^<]*?)\\s*</(?:\\w+:)?" + tag + ">", "g"))]
    .map(m => m[1]);
  const subject = values("issuerCIK"), parties = [...values("cik"), ...values("reportingPersonCIK")];
  return /^\s*<\?xml[^>]*\?>\s*<(?:\w+:)?edgarSubmission\b/.test(body) && values("submissionType").join() === event.form &&
    subject.length === 1 && subject[0] === event.cik && parties.length > 0 &&
    parties.every(cik => /^\d{10}$/.test(cik) && cik !== event.cik);
}

// A structured Form 25 notification of removal for this issuer that names one class: debt or preferred stock, never the
// common stock. Any mention of common or ordinary shares, units, beneficial interests, warrants or rights withholds.
function otherClass(event: EventTarget, body: string) {
  const issuer = [...body.matchAll(/<issuer>\s*<cik>\s*(\d{10})\s*<\/cik>/g)].map(m => m[1]);
  const classes = [...body.matchAll(/<descriptionClassSecurity>([^<]{1,500})<\/descriptionClassSecurity>/g)].map(m => m[1]);
  return /^\s*<\?xml[^>]*\?>\s*<notificationOfRemoval>/.test(body) && issuer.length === 1 && issuer[0] === event.cik &&
    classes.length === 1 && /\bnotes?\b|\bdebentures?\b|\bbonds?\b|\bpreferred\b/i.test(classes[0]) &&
    !/\bcommon\b|\bordinary\b|beneficial interest|\bunits?\b|\bwarrants?\b|\brights?\b/i.test(classes[0]);
}

// Follow exactly one local HTML exhibit, never an arbitrary document link.
function releaseName(body: string) {
  const links = [...body.matchAll(/\bhref\s*=\s*["']([^"']+)["']/ig)].map(m => m[1].split("#")[0]);
  const names = new Set(links.filter(name => name && !name.endsWith(".xsd")));
  return names.size === 1 ? filename.safeParse([...names][0]).data : undefined;
}

function text(page: Page) {
  return page.body.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(style|script|ix:header)\b[^>]*>[\s\S]*?<\/\1\s*>/ig, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);/ig, (_, n: string) => {
      const value = /^x/i.test(n) ? parseInt(n.slice(1),16) : Number(n);
      return value <= 0x10ffff ? String.fromCodePoint(value) : " ";
    }).replace(/&nbsp;/ig, " ").replace(/&amp;/ig, "&").replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ").trim();
}

// Inline formatting or a comment can split a word: "divi<span>dend</span>",
// "dilu<!-- -->ted". The signal screen also reads each document with those
// removed outright, as a browser renders it. The hidden XBRL header is still
// dropped whole.
const INLINE = /<\/?(?:span|font|b|i|u|em|strong|sup|sub|small|a|ix:(?!header\b)[a-z]+)\b[^>]*>/gi;
const rendered = (page: Page) => text({ ...page, body: page.body.replace(/<!--[\s\S]*?-->/g, "").replace(INLINE, "") });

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
  // Callers also pass the rendered text (see INLINE).
  const notes=t.replace(/(Securities registered pursuant to Section 12\(b\).{1,3000}?)(?=Indicate by check mark)/i,
    cover=>cover.replace(/\d+\.\d+% (?:Senior )?Notes due (?:[A-Za-z]+ )?\d{4}\s*[A-Z0-9]+\s*(?:The NASDAQ Stock Market LLC|New York Stock Exchange)/gi," "));
  // Any note, debenture or term loan outside the cover, footnote markers
  // included ("Senior Notes1"), money raised and any form of "borrow" hold.
  // So does "issued" before any punctuation ("shares were issued."), unless
  // it issued a press or news release.
  return material(t) || /\b(?:senior|secured|unsecured|subordinated|convertible|exchangeable|guaranteed) notes?(?![a-z])|\bnotes? (?:due|maturing)\b|debentures?(?![a-z])|term[- ]loan|\braised\b/i.test(notes) || /offering|issuance|issuing|\bissued\b(?! a (?:press|news) release)|\bissues?\b[^.;]{0,60}?\b(?:shares|stock|notes|debt|securities)\b|dividend|transfer of|aggregate principal|credit line|capital update|share authorization|equity awards?|restricted stock|stock options?|convertible|dilut|takeover|sale agreement|capital raise|borrow|sale of securities|debt securities/i.test(t) ||
    /offering|issuance|issued(?!a(?:press|news)release)|dividend|borrow|buyback|capitalupdate|guidance|repurchase|divestiture/i.test(t.replace(/\s/g,""));
}

// An officer 8-K that counts shares or equity awards, or grants, awards,
// issues, allots or sells them, changes what holders own. Read from the first
// item heading on, so the cover's listed classes do not count. On Dec 8-11
// every officer 8-K this matches (APO, EIX, HII, HPQ, PANW, T) was held for
// other reasons; none of the six cleared ones matches.
const SHARE_COUNT = /\b\d[\d,.]*\s*(?:million\s+|thousand\s+)?(?:(?:class [a-z] )?(?:common |ordinary )?shares?|(?:restricted |performance )?stock(?: units?)?|units?|options?|warrants?|RSUs?|PSUs?)\b/i;
const EQUITY = String.raw`(?:shares?|stock(?! exchange| market)(?: units?)?|RSUs?|PSUs?|options?|warrants?)`;
const SHARE_GRANT = new RegExp(String.raw`\b(?:grant|award|issu|allot|sold|sell)\w*\b[^.;]{0,80}\b${EQUITY}\b|\b${EQUITY}\b[^.;]{0,80}\b(?:grant|award|issu|allot|sold)\w*`, "i");
const items = (t: string) => t.slice(Math.max(t.search(/\bitem \d\.\d\d\b/i), 0));

// An amended officer notice changes what was disclosed; the original's pay terms were reviewed with the original, an
// amendment's never were. So an 8-K/A clears only if its whole text, explanatory note and exhibit included, states no
// amount of money, no share or unit count and no pay, benefit or award at all ("a $4,000,000 signing bonus", "ten
// million common shares", "CAD 200,000 annually", "a cash stipend of 200,000 per year", "a pension and relocation
// benefits"). It fails closed: a currency by sign, code or name, a number in the thousands, a scale word, any number
// with a pay period, or any word of pay holds it. Only the cover's list of registered securities and Item 5.02's
// standard caption are set aside. Originals keep the narrower screen above.
const PAY_PERIOD = String.raw`(?:annualized|annual(?:ly)?(?! (?:general |special )?(?:meeting|report))|semi-?annual(?:ly)?|yearly|monthly|quarterly|(?:bi-?)?weekly|per (?:diem|year|annum|month|quarter|week|day|hour|meeting)|(?:a|each|every) (?:year|month|quarter|week|day|meeting))\b`;
const AMENDED_TERMS = new RegExp([
  String.raw`[$€£¥₹₩¢]|\b(?:USD|EUR|GBP|CHF|JPY|dollars?|euros?|cents?|pounds?|yen|yuan|renminbi|francs?|pesos?|rupees?|kron(?:a|e|or|er)|reais|shekels?)\b`,
  String.raw`\b\d{1,3}(?:,\d{3})+|\b(?:hundred|thousand|million|billion)\b`,
  String.raw`\b\d[\d,]*(?:\.\d+)?\b[^.;]{0,60}?\b${PAY_PERIOD}|\b${PAY_PERIOD}[^.;]{0,60}?\d`,
  String.raw`\b(?:shares?|stock(?! exchange| market)|equity|units?|options?|warrants?|RSUs?|PSUs?)\b`,
  String.raw`compensat|salar(?:y|ies)|bonus|award|grant|incentive|severance|retention|remunerat|perquisite|\bperks?\b|retainer`,
  String.raw`\b401\(k\)|\b(?:medical|dental|health|life|vision) (?:insurance|coverage|plan|benefits?)\b`,
  String.raw`stipend|pension|relocat|\bbenefits?\b|allowance|reimburs|gross[- ]?up|honorari|\bwages?\b|\bcash\b`,
  String.raw`(?:employment|consulting|separation|transition|retirement|advisory) (?:agreement|arrangement)|offer letter`,
  String.raw`\bfees?\b|\bpa(?:y|ys|id|ying|yable|yment|yments)\b|\bvest`,
].join("|"), "i");
// Other currency codes are read in capitals only, so that words like "try" are not codes.
const CURRENCY_CODE = /\b(?:USD|EUR|GBP|CHF|JPY|CAD|AUD|NZD|CNY|RMB|HKD|SGD|INR|KRW|TWD|SEK|NOK|DKK|PLN|CZK|HUF|MXN|BRL|ZAR|ILS|TRY|AED|SAR)\b/;
function amendedTerms(t: string) {
  const text = t.replace(/Securities registered pursuant to Section 12\(b\).{1,3000}?(?=Indicate by check mark)/i, " ")
    .replace(/departure of directors.{0,180}?compensatory arrangements of certain officers/gi, " ");
  return AMENDED_TERMS.test(text) || CURRENCY_CODE.test(text);
}

function missingAttachment(t:string,event:EventTarget) {
  // A prior employment agreement cited by filing date does not imply a new
  // attachment. Do not excuse undated citations, links or a current exhibit list.
  const notice=event.items.join(",")==="5.02" ? t.replace(
    /was filed with the Securities and Exchange Commission as Exhibit 10\.\d+ with the Company[’']s Form 8-K filed on ([A-Za-z]+ \d{1,2}, \d{4})/gi,
    (citation,date)=>Date.parse(date+" UTC")<Date.parse(event.filed)?" ":citation) : t;
  return /\b99\.\d|(?:press|news) release|exhibit\s+\d+\.|\b10\.\d/i.test(notice);
}

function classify(event: EventTarget, primary: Page, exhibit?: Page):
  "governance" | "product" | "declared" | "registration" | "historical" | "results" | undefined {
  if (!candidate(event) || primary.url !== directory(event) + primary.name ||
      (exhibit && exhibit.url !== directory(event) + exhibit.name)) return;
  if (structured(event) || primary.name === XML) {
    if (exhibit || primary.name !== XML || !structured(event)) return;
    if (event.form.startsWith("SCHEDULE 13D")) return holderSubject(event, primary.body) ? "historical" : undefined;
    return otherClass(event, primary.body) ? "registration" : undefined;
  }
  const t = text(primary);
  const shown = rendered(primary);
  if (/undeclared automated tool|rate threshold exceeded/i.test(t)) return;
  if (event.form === "424B3") {
    const screened=t.replace(/notional financing cost|selected risk considerations|transaction referencing the index/ig, "")
      .replace(/not sponsored, endorsed, sold or promoted by/ig, "")
      .replace(/purchase (?:the notes|notes from you) in the secondary market/ig, "");
    if (!exhibit && wrapped(primary, event.form) && !material(screened) && product(t)) return "product";
    return;
  }
  if (event.form === "S-8 POS") {
    // Standard S-8 registrations issue shares. Require affirmative removal of
    // unsold plan shares. A bare effectiveness notice never proves this.
    if (!exhibit && wrapped(primary,event.form) && !conflict(t) && !conflict(shown) && t.length<16000 &&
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
  const releaseShown=exhibit?rendered(exhibit):"";
  const fullShown=shown+" "+releaseShown;
  if (material(t) || material(release) || release.length>12000) return;
  if (event.items.includes("5.02")) {
    if(conflict(full) || conflict(fullShown)) return;
    if(event.form==="8-K/A" && (amendedTerms(full) || amendedTerms(fullShown))) return;
    if([items(t)+" "+release,items(shown)+" "+releaseShown]
      .some(x=>SHARE_COUNT.test(x) || SHARE_GRANT.test(x))) return;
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
      // A structured form is read from its own XML, whatever view the submissions page lists as primary.
      const name = structured(event) ? { success: at >= 0, data: XML } : filename.safeParse(recent.primaryDocument[at]);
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
