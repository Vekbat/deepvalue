import { SaxesParser } from "saxes";
import type { EventTarget } from "./submissionWindow";

// The two structured filings a standing rule reads (src/data/universe/filingRules.ts): a Schedule 13D's parties and the
// class a Form 25 removes, each from its own primary_doc.xml. The document is untrusted: it is parsed as namespaced
// XML (saxes, as the XBRL instance reader in src/data/providers/edgar/instance.ts), character and entity references are
// decoded by the parser, a document type declaration is refused, and every value is read from its place in the
// schema, never matched as text. Anything the reader cannot place, or that names more than it expects, does not clear.

type Element = { uri: string; local: string; text: string; interrupted?: boolean; children: Element[] };

/** The document as a tree of elements, or null when it is not well-formed XML, declares a document type, or is too large. */
export function readXml(body: string): Element | null {
  if (body.length > 1_000_000) return null;
  const parser = new SaxesParser({ xmlns: true, position: false });
  const stack: Element[] = [];
  let root: Element | null = null;
  let failed = false;
  parser.on("error", () => { failed = true; });
  parser.on("doctype", () => { failed = true; });
  parser.on("opentag", tag => {
    const element: Element = { uri: tag.uri, local: tag.local, text: "", children: [] };
    if (stack.length) stack.at(-1)!.children.push(element);
    else if (root) failed = true;
    else root = element;
    stack.push(element);
  });
  const text = (chunk: string) => { if (stack.length) stack.at(-1)!.text += chunk; };
  // Never silently concatenate fragments separated by markup inside a scalar value.
  const interrupt = () => { if (stack.length) stack.at(-1)!.interrupted = true; };
  parser.on("comment", interrupt);
  parser.on("processinginstruction", interrupt);
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", () => { stack.pop(); });
  try {
    parser.write(body).close();
  } catch {
    return null;
  }
  return failed || stack.length ? null : root;
}

/** Elements at `path` below `from`, each step a local name in the root's namespace. */
function at(from: Element, uri: string, ...path: string[]): Element[] {
  let level = [from];
  for (const local of path) level = level.flatMap(element => element.children.filter(c => c.uri === uri && c.local === local));
  return level;
}
/** Every element named `local` anywhere in the document, in any namespace. */
function anywhere(from: Element, local: string): Element[] {
  return [...(from.local === local ? [from] : []), ...from.children.flatMap(child => anywhere(child, local))];
}
const value = (element: Element) => element.children.length || element.interrupted ? "" : element.text.replace(/\s+/g, " ").trim();
const CIK = /^\d{10}$/;

export const SCHEDULE_13D = "http://www.sec.gov/edgar/schedule13D";

/**
 * A structured Schedule 13D (EDGAR schema X02xx) about the issuer: it names the issuer as its one subject (issuerCIK),
 * and every party, each filer and each reporting person, by a CIK that is not the issuer's. A reporting person without
 * a CIK leaves the parties incomplete, so the filing withholds; so does a 13D the SEC lists under the issuer as its
 * filer (`holder`), and one that names the issuer's CIK anywhere else. When the issuer itself files or reports, it
 * reports its own stake in another company: a holding, perhaps an acquisition, the filed statements may not show.
 */
export function holderSubject(event: EventTarget, body: string): boolean {
  const root = readXml(body);
  if (!root || root.uri !== SCHEDULE_13D || root.local !== "edgarSubmission" || event.holder === "filer") return false;
  const type = at(root, SCHEDULE_13D, "headerData", "submissionType").map(value);
  const subject = at(root, SCHEDULE_13D, "formData", "coverPageHeader", "issuerInfo", "issuerCIK").map(value);
  const filers = at(root, SCHEDULE_13D, "headerData", "filerInfo", "filer", "filerCredentials", "cik").map(value);
  const persons = at(root, SCHEDULE_13D, "formData", "reportingPersons", "reportingPersonInfo");
  const reporting = persons.map(person => at(person, SCHEDULE_13D, "reportingPersonCIK").map(value));
  const parties = [...filers, ...reporting.flat()];
  // Every CIK the document states, wherever it states it: only the one subject may be the issuer's.
  const stated = ["issuerCIK", "reportingPersonCIK", "cik"].flatMap(local => anywhere(root, local)).map(value);
  const issuer = event.cik.padStart(10, "0");
  return type.length === 1 && type[0] === event.form && subject.length === 1 && subject[0].padStart(10, "0") === issuer &&
    filers.length > 0 && persons.length > 0 && reporting.every(ciks => ciks.length === 1) &&
    parties.every(cik => CIK.test(cik) && cik !== issuer) &&
    stated.every(cik => /^\d{1,10}$/.test(cik)) &&
    stated.filter(cik => cik.padStart(10, "0") === issuer).length === 1 && anywhere(root, "issuerCIK").length === 1;
}

/**
 * A structured Form 25 notification of removal for this issuer (its one issuer CIK) that names one class, a single
 * class of notes, debentures or bonds, or of preferred stock (removedClass). Anything else withholds.
 */
export function otherClass(event: EventTarget, body: string): boolean {
  const root = readXml(body);
  if (!root || root.local !== "notificationOfRemoval") return false;
  const issuers = at(root, root.uri, "issuer");
  const ciks = issuers.flatMap(issuer => at(issuer, root.uri, "cik")).map(value);
  const classes = anywhere(root, "descriptionClassSecurity");
  return issuers.length === 1 && ciks.length === 1 && /^\d{1,10}$/.test(ciks[0]) && ciks[0].padStart(10, "0") === event.cik.padStart(10, "0") &&
    classes.length === 1 && at(root, root.uri, "descriptionClassSecurity").length === 1 && removedClass(value(classes[0])) !== null;
}

/** Words that name the common equity or another class of equity, a unit or a right: any one withholds. */
const EQUITY = /\b(?:common|ordinary|class [a-z]\b|units?|warrants?|rights?|beneficial interests?|capital stock|membership|partnership|american depositary|ads|adrs?)\b/;
/** Words that join two classes in one description: "Notes due 2026 and Notes due 2031", "Class A Shares and …". */
const JOINED = /,|\band\b|&|;|\bor\b|\+|\bplus\b/;
const DEBT = /\b(?:notes?|debentures?|bonds?)\b/g;
const PREFERRED = /\b(?:preferred|preference)\b/g;

/**
 * The kind of one class a Form 25 removes, from its description (entities already decoded), or null unless it names
 * exactly one class of debt or of preferred stock and nothing else: no common or other equity, unit, warrant or right,
 * no second class joined to it, and no share or stock that is not the preferred's own ("preferred stock", or the
 * standard "Depositary Shares each representing a 1/40th interest in a share of … Preferred Stock, Series E").
 */
export function removedClass(description: string): "debt" | "preferred" | null {
  const text = description.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase()
    // Commas can separate classes. Keep only punctuation within a single preferred class description.
    .replace(/^depositary shares, each representing /, "depositary shares each representing ")
    // A preferred's par value or liquidation preference per share is part of its own description.
    .replace(/,? (?:\$[\d.,]+ )?(?:par value|liquidation preference)(?: of)?(?: \$[\d.,]+)?(?: per share)?/g, "")
    .replace(/\b(preferred|preference) (stock|shares?), series ([a-z0-9-]+)$/, "$1 $2 series $3");
  if (!text || text.length > 300 || EQUITY.test(text) || JOINED.test(text)) return null;
  const debt = text.match(DEBT)?.length ?? 0, preferred = text.match(PREFERRED)?.length ?? 0;
  if (debt + preferred !== 1 || (text.match(/\bseries\b/g)?.length ?? 0) > 1) return null;
  const rest = text
    .replace(/^depositary shares,? each representing an? [\w/ .-]{1,40}? interest in an? share of\b/, "")
    .replace(/\b(preferred|preference) (?:stock|shares?)\b/g, "$1");
  return /\bshares?\b|\bstock\b|\bdepositary\b|\bequity\b|\binterests?\b/.test(rest) ? null : debt ? "debt" : "preferred";
}
