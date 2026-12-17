// Public repository. A display-only entitlement cannot satisfy this policy.
// Record owner-confirmed scope in code. A runtime flag cannot grant additional
// feeds or authorize a privileged release. It permits a paid call in two places
// only: the memo lane, under paidAI() below, and the weekly refresh's one filing
// reader step, under filingAI() below.
export const providers = {
  "Yahoo Finance": ["daily OHLC and splits","adjusted security and index returns","foreign closes, shares and FX"],
  "Index membership": ["effective constituents and share classes"],
  "Bank of England": ["GBP IUDMNPY attribution and input rights"],
  "ECB": ["EUR AAA spot 10Y valuation use"],
  "Japan MOF": ["JPY JGB 10Y attribution and input rights"],
  "CanDeal": ["CAD benchmark 10Y via Bank of Canada"],
  "RBA": ["AUD F2 10Y financial data terms"],
  "Trading Economics": ["CHF Switzerland 10Y"],
  "NYU Stern": ["premium, beta, leverage, multiple and spread vintages"],
} as const;
// Existing chart, history, share and FX inputs for public Git, app and exports.
export const approvedPublicFeeds:ReadonlySet<string> = new Set(["SEC EDGAR","US Treasury","Yahoo Finance"]);
export const requiredPublicFeeds = ["SEC EDGAR","US Treasury",...Object.keys(providers)] as const;
export const publicPolicy = {required:requiredPublicFeeds, approved:approvedPublicFeeds};
export function controls(env:NodeJS.ProcessEnv) {
  const missing = requiredPublicFeeds.filter(p=>!approvedPublicFeeds.has(p));
  return {
    live:env.REFRESH_COLLECT==="true", publish:env.REFRESH_PUBLISH==="true" && env.REFRESH_KILL==="false" && !missing.length,
    // The refresh evaluation never makes a paid call, whatever the memo lane's switch says. In the weekly collect job
    // only the step "Read filings (Anthropic Batches)" may, under filingAI() (scripts/refresh/filingReaderRun.ts).
    missing, paidAI:false, reportOnly:true, externalNotifications:false,
  };
}

/**
 * Paid AI (the memo lane, .github/workflows/memos.yml) is off unless the owner sets the repository variable
 * DEEPVALUE_MEMO_AI to exactly "true". Anything else, including unset, "TRUE" or "1", keeps it off. Even when on, the
 * lane also needs its keys, a known price for every model and room under both spending caps (scripts/memos/budget.ts),
 * and DEEPVALUE_STOP=true stops it.
 */
export const MEMO_AI_SWITCH = "DEEPVALUE_MEMO_AI";
export function paidAI(env:NodeJS.ProcessEnv): {memos:boolean; reason:string} {
  if (env.DEEPVALUE_STOP === "true") return {memos:false, reason:"DEEPVALUE_STOP is true"};
  if (env[MEMO_AI_SWITCH] !== "true") return {memos:false, reason:MEMO_AI_SWITCH+" is not set to true"};
  return {memos:true, reason:MEMO_AI_SWITCH+" is true"};
}

/**
 * The AI filing reader (plan Q1, scripts/refresh/filingReader.ts) is off unless the owner sets the repository variable
 * DEEPVALUE_FILING_AI to exactly "true". Off, the weekly review is unchanged: a current report no rule covers takes the
 * generic note (owner decision D6). On, it reads those filings, and any filing it cannot read (no key, a cap, the stop,
 * a deadline, an error) withholds its issuer. DEEPVALUE_STOP=true stops it before any call.
 */
export const FILING_AI_SWITCH = "DEEPVALUE_FILING_AI";
export function filingAI(env:NodeJS.ProcessEnv): {on:boolean; reason:string} {
  if (env.DEEPVALUE_STOP === "true") return {on:false, reason:"DEEPVALUE_STOP is true"};
  if (env[FILING_AI_SWITCH] !== "true") return {on:false, reason:FILING_AI_SWITCH+" is not set to true"};
  return {on:true, reason:FILING_AI_SWITCH+" is true"};
}

// Specific to the weekly reconstruction. Owner-approved public inputs only.
// Legacy commands retain their existing restrictions on other source paths.
// This list describes the configured scope, not an independent license opinion.
const weeklySources = ["SEC EDGAR","US Treasury","Yahoo Finance","Wikipedia constituents",
  "Bank of England","ECB","Japan MOF","Statistics Canada","RBA","Swiss National Bank","NYU Stern"] as const;
export const weeklyPolicy = {required:weeklySources,approved:new Set<string>(weeklySources)};
