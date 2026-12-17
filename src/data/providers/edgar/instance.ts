// =============================================================================
// A FILING'S OWN XBRL INSTANCE
// The SEC's company facts leave out every fact that carries a dimension (share
// class, product, segment) and every company-specific (extension) tag. A
// filing's XBRL instance has them all. This reads one: it finds the instance in
// the filing's folder on EDGAR (for inline XBRL, the extracted `*_htm.xml`),
// parses it, and returns its facts with their contexts.
//
// The instance is untrusted data: it is parsed as XML and nothing in it is run
// or followed. Requests go through EdgarClient (cached, spaced, SEC User-Agent).
// =============================================================================

import { SaxesParser } from "saxes";
import { type EdgarClient, unlessMissing } from "./client";

/** One fact of a filing's instance. */
export interface InstanceFact {
  /** prefix:name, with the standard prefixes for the standard taxonomies (us-gaap, dei, srt). */
  concept: string;
  /** The value as a number; null for text or a nil fact. */
  value: number | null;
  /** The unit, e.g. "USD", "shares", "USD/shares"; null for text. */
  unit: string | null;
  /** Period start, for a duration. */
  start?: string;
  /** Period end, or the date of a point-in-time fact. */
  end: string;
  /** "INF" or a number of decimal places, as the filing states it. */
  decimals: string | null;
  /** Axis → member (prefix:name each); empty for a fact with no dimension. */
  dimensions: Record<string, string>;
  /** A short cover-page (dei) text fact's value, trimmed (a class's trading symbol); absent for every other fact. */
  text?: string;
}

/** Cover-page (dei) text facts up to this many characters keep their value; other text (text blocks) is dropped. */
const SHORT_TEXT = 64;

/** Namespaces of the standard taxonomies, by the prefix used for them here whatever prefix the filing chose. */
const STANDARD_PREFIX: [RegExp, string][] = [
  [/^http:\/\/fasb\.org\/us-gaap\//, "us-gaap"],
  [/^http:\/\/fasb\.org\/srt\//, "srt"],
  [/^http:\/\/xbrl\.sec\.gov\/dei\//, "dei"],
];
const XBRLI = "http://www.xbrl.org/2003/instance";
const XBRLDI = "http://xbrl.org/2006/xbrldi";
const LINK = "http://www.xbrl.org/2003/linkbase";

interface Context {
  start?: string;
  end?: string;
  dimensions: Record<string, string>;
}

/** The day before an XBRL end date that is written as a date-time at midnight would be the same day; dates are kept as days. */
const day = (text: string): string => text.trim().slice(0, 10);

/**
 * Parses an XBRL instance document into facts. Pure: no network, no file access. Facts whose context or unit is
 * not declared are dropped; footnotes, schema references and the like are ignored.
 */
export function parseInstance(xml: string): InstanceFact[] {
  const parser = new SaxesParser({ xmlns: true, position: false });
  const contexts = new Map<string, Context>();
  const units = new Map<string, string>();
  const raw: { concept: string; contextRef: string; unitRef: string | null; decimals: string | null; nil: boolean; text: string }[] = [];
  // Every prefix → namespace declared in the document, for the QNames written as text (dimension members).
  const declared = new Map<string, string>();

  const prefixFor = (uri: string, fallback: string): string => {
    for (const [pattern, prefix] of STANDARD_PREFIX) if (pattern.test(uri)) return prefix;
    return fallback;
  };
  const qnameText = (text: string): string => {
    const value = text.trim();
    const colon = value.indexOf(":");
    if (colon < 0) return value;
    const prefix = value.slice(0, colon);
    const uri = declared.get(prefix);
    return `${uri ? prefixFor(uri, prefix) : prefix}:${value.slice(colon + 1)}`;
  };

  // State while inside a context, a unit or a fact.
  let context: { id: string; value: Context; axis: string | null; typed: boolean } | null = null;
  let periodPart: "start" | "end" | "instant" | null = null;
  let unit: { id: string; measures: string[]; numerator: string[]; denominator: string[]; part: "numerator" | "denominator" | null; inMeasure: boolean } | null = null;
  let fact: (typeof raw)[number] | null = null;
  let depth = 0;
  let factDepth = -1;
  let text = "";

  parser.on("opentag", (node) => {
    depth += 1;
    // A service page can be well-formed XML. Treating it as an empty instance would
    // turn an outage into pending facts for just this issuer.
    if (depth === 1 && (node.uri !== XBRLI || node.local !== "xbrl")) throw new Error("Expected an XBRL instance");
    for (const [prefix, uri] of Object.entries(node.ns ?? {})) if (prefix) declared.set(prefix, uri);
    const uri = node.uri;
    const local = node.local;
    if (fact) return; // Markup inside a fact's value (escaped HTML in a text block) is part of its text.
    text = "";
    if (uri === XBRLI && local === "context") {
      context = { id: String(node.attributes.id?.value ?? ""), value: { dimensions: {} }, axis: null, typed: false };
      return;
    }
    if (context) {
      if (uri === XBRLI && (local === "startDate" || local === "endDate" || local === "instant")) {
        periodPart = local === "startDate" ? "start" : local === "endDate" ? "end" : "instant";
      } else if (uri === XBRLDI && (local === "explicitMember" || local === "typedMember")) {
        context.axis = qnameText(String(node.attributes.dimension?.value ?? ""));
        context.typed = local === "typedMember";
      }
      return;
    }
    if (uri === XBRLI && local === "unit") {
      unit = { id: String(node.attributes.id?.value ?? ""), measures: [], numerator: [], denominator: [], part: null, inMeasure: false };
      return;
    }
    if (unit) {
      if (uri === XBRLI && local === "unitNumerator") unit.part = "numerator";
      else if (uri === XBRLI && local === "unitDenominator") unit.part = "denominator";
      else if (uri === XBRLI && local === "measure") unit.inMeasure = true;
      return;
    }
    if (uri === XBRLI || uri === LINK) return;
    const contextRef = node.attributes.contextRef?.value;
    if (contextRef === undefined) return;
    const prefix = prefixFor(uri, node.prefix || "ns");
    const nil = Object.values(node.attributes).some((a) => a.local === "nil" && String(a.value).trim() === "true");
    fact = {
      concept: `${prefix}:${local}`,
      contextRef: String(contextRef),
      unitRef: node.attributes.unitRef ? String(node.attributes.unitRef.value) : null,
      decimals: node.attributes.decimals ? String(node.attributes.decimals.value) : null,
      nil,
      text: "",
    };
    factDepth = depth;
  });

  parser.on("text", (chunk) => {
    if (fact) fact.text += chunk;
    else text += chunk;
  });
  parser.on("cdata", (chunk) => {
    if (fact) fact.text += chunk;
  });

  parser.on("closetag", (node) => {
    const uri = node.uri;
    const local = node.local;
    if (fact) {
      if (depth === factDepth) {
        raw.push(fact);
        fact = null;
        factDepth = -1;
      }
      depth -= 1;
      return;
    }
    depth -= 1;
    if (context) {
      if (periodPart && uri === XBRLI && (local === "startDate" || local === "endDate" || local === "instant")) {
        if (periodPart === "start") context.value.start = day(text);
        else context.value.end = day(text);
        periodPart = null;
      } else if (uri === XBRLDI && (local === "explicitMember" || local === "typedMember")) {
        if (context.axis) context.value.dimensions[context.axis] = context.typed ? text.trim() : qnameText(text);
        context.axis = null;
      } else if (uri === XBRLI && local === "context") {
        contexts.set(context.id, context.value);
        context = null;
      }
      return;
    }
    if (unit) {
      if (uri === XBRLI && local === "measure") {
        const measure = text.trim().replace(/^[^:]*:/, "");
        (unit.part === "numerator" ? unit.numerator : unit.part === "denominator" ? unit.denominator : unit.measures).push(measure);
        unit.inMeasure = false;
      } else if (uri === XBRLI && (local === "unitNumerator" || local === "unitDenominator")) {
        unit.part = null;
      } else if (uri === XBRLI && local === "unit") {
        units.set(unit.id, unit.numerator.length ? `${unit.numerator.join("*")}/${unit.denominator.join("*")}` : unit.measures.join("*"));
        unit = null;
      }
    }
  });

  parser.write(xml).close();

  const out: InstanceFact[] = [];
  for (const entry of raw) {
    const ctx = contexts.get(entry.contextRef);
    if (!ctx?.end) continue;
    const unitName = entry.unitRef ? units.get(entry.unitRef) : null;
    if (entry.unitRef && !unitName) continue;
    const number = entry.nil || !unitName ? null : Number(entry.text.trim());
    const text = !unitName && !entry.nil && entry.concept.startsWith("dei:") ? entry.text.trim() : "";
    out.push({
      concept: entry.concept,
      value: number === null || !Number.isFinite(number) ? null : number,
      unit: unitName ?? null,
      ...(ctx.start ? { start: ctx.start } : {}),
      end: ctx.end,
      decimals: entry.decimals,
      dimensions: { ...ctx.dimensions },
      ...(text && text.length <= SHORT_TEXT ? { text } : {}),
    });
  }
  return out;
}

// ── Finding a filing's instance on EDGAR ─────────────────────────────────────

interface DirectoryListing {
  directory?: { item?: { name: string; type?: string; size?: string | number }[] };
}

/** Linkbases, schemas and summaries that sit beside the instance in a filing's folder. */
const NOT_INSTANCE = /(_(cal|def|lab|pre|ref)\.xml|FilingSummary\.xml|MetaLinks|\.xsd)$/i;

/**
 * The instance's file name among a filing's documents: the extracted `*_htm.xml` of an inline XBRL filing, else
 * the one `.xml` that is not a linkbase or a summary (older filings name it `ticker-yyyymmdd.xml`).
 */
export function instanceFileName(names: string[]): string | null {
  const extracted = names.find((name) => /_htm\.xml$/i.test(name));
  if (extracted) return extracted;
  const candidates = names.filter((name) => /\.xml$/i.test(name) && !NOT_INSTANCE.test(name) && !/^primary_doc|^R\d+\.xml$/i.test(name));
  return candidates.length === 1 ? candidates[0]! : (candidates.find((name) => /^[a-z0-9-]+-\d{8}\.xml$/i.test(name)) ?? null);
}

const HOUR = 3_600_000;
/** Filings do not change once made. */
const FILING_MAX_AGE = 365 * 24 * HOUR;
const folderUrl = (cik: string, accession: string): string =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}`;

/** A filing to read, as the SEC's list of a company's filings names it. */
export interface FilingToRead {
  cik: string;
  accession: string;
  form: string;
  filed: string;
}

export interface FilingFacts extends FilingToRead {
  facts: InstanceFact[];
}

/**
 * Reads filings' instances through the EDGAR client. Only the facts a caller asks for are kept (`keep`), so a
 * caller reading a few concepts from many filings does not hold every fact of each in memory.
 */
export class FilingInstanceReader {
  constructor(private readonly client: EdgarClient) {}

  async read(filing: FilingToRead, keep: (fact: InstanceFact) => boolean = () => true): Promise<FilingFacts | null> {
    const base = folderUrl(filing.cik, filing.accession);
    // A filing the SEC has no folder or instance for is read as none; an outage or a page that is not the listing stops
    // the read (review of 7290d3c3: three 503s here read as a missing instance, then as an issuer's pending facts).
    const listing = await unlessMissing(this.client.getJson<DirectoryListing>(`${base}/index.json`, FILING_MAX_AGE));
    if (!listing) return null;
    const name = instanceFileName((listing.directory?.item ?? []).map((item) => item.name));
    if (!name) return null;
    const xml = await unlessMissing(this.client.getText(`${base}/${name}`, FILING_MAX_AGE));
    if (xml === null) return null;
    return { ...filing, facts: parseInstance(xml).filter(keep) };
  }
}
