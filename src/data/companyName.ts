import universeFile from "./universe/companies.json";

// =============================================================================
// COMPANY NAMES
// The SEC's registrant names are written for filing, not for reading:
// "COSTCO WHOLESALE CORP /NEW", "AMAZON COM INC". This gives the name a person
// would use.
// =============================================================================

/** Names in common use, for the companies with saved data. */
const COMMON_NAMES: Record<string, string> = {
  AAPL: "Apple",
  MSFT: "Microsoft",
  GOOGL: "Alphabet",
  AMZN: "Amazon",
  NVDA: "NVIDIA",
  META: "Meta Platforms",
  NFLX: "Netflix",
  CRM: "Salesforce",
  COST: "Costco",
  WMT: "Walmart",
  HD: "Home Depot",
  MCD: "McDonald's",
  NKE: "Nike",
  SBUX: "Starbucks",
  PG: "Procter & Gamble",
  KO: "Coca-Cola",
  PEP: "PepsiCo",
  JNJ: "Johnson & Johnson",
  UNH: "UnitedHealth Group",
  HCA: "HCA Healthcare",
  CAT: "Caterpillar",
  LMT: "Lockheed Martin",
  ITW: "Illinois Tool Works",
  UNP: "Union Pacific",
  DIS: "Walt Disney",
};

const LEGAL_FORMS: Record<string, string> = {
  INC: "Inc.",
  CORP: "Corp.",
  CO: "Co.",
  LTD: "Ltd.",
  LLC: "LLC",
  LP: "LP",
  PLC: "plc",
  NV: "N.V.",
  SA: "S.A.",
  AG: "AG",
};

/** Short words that stay in capitals because they are initials. */
const INITIALISMS = new Set(["IBM", "HCA", "UPS", "CVS", "AMD", "KLA", "ADP", "RTX", "PNC", "CSX", "NRG", "HP", "GE", "BP", "USA", "US", "3M"]);

const SMALL_WORDS = new Set(["and", "of", "the", "for", "in", "on", "at", "de", "la"]);

/** A readable version of an SEC registrant name. */
export function cleanCompanyName(name: string): string {
  // "/NEW", "/DE/", "/MD" and the like mark a re-registration or a state; they are not part of the name.
  const trimmed = name.replace(/\s*\/[A-Za-z]{2,4}\/?\s*$/, "").replace(/\s+/g, " ").trim();
  // A name that already has lower-case letters was written with care; leave its casing alone.
  if (/[a-z]/.test(trimmed)) return trimmed;

  const words = trimmed.split(" ");
  const out: string[] = [];
  words.forEach((word, i) => {
    const bare = word.replace(/[.,]/g, "");
    // "AMAZON COM INC" is how the SEC writes Amazon.com.
    if (bare === "COM" && i > 0) {
      out[out.length - 1] = `${out[out.length - 1]}.com`;
      return;
    }
    if (LEGAL_FORMS[bare]) return out.push(LEGAL_FORMS[bare]);
    if (INITIALISMS.has(bare) || /^[A-Z]&[A-Z]$/.test(bare)) return out.push(bare);
    const lower = word.toLowerCase();
    if (i > 0 && SMALL_WORDS.has(lower)) return out.push(lower);
    // Capitalise the first letter and any letter after a hyphen or apostrophe-free break.
    out.push(lower.replace(/(^|[-/])([a-z])/g, (_, lead: string, letter: string) => `${lead}${letter.toUpperCase()}`));
  });
  return out.join(" ");
}

/** Names in common use for the S&P 500 members, from the universe list (scripts/universe/members.ts). */
const UNIVERSE_NAMES = new Map((universeFile as { entries: { ticker: string; name: string }[] }).entries.map((e) => [e.ticker, e.name]));

/** The name to show for a company: the one in common use when it is known, else the cleaned registrant name. */
export function displayName(ticker: string, registrantName: string): string {
  const symbol = ticker.toUpperCase();
  return COMMON_NAMES[symbol] ?? UNIVERSE_NAMES.get(symbol) ?? cleanCompanyName(registrantName);
}
