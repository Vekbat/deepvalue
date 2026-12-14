// Public repository. A display-only entitlement cannot satisfy this policy.
// Record owner-confirmed scope in code. A runtime flag cannot grant additional
// feeds, permit a paid call or authorize a privileged release.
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
    missing, paidAI:false, reportOnly:true, externalNotifications:false,
  };
}

// Specific to the weekly reconstruction. Owner-approved public inputs only.
// Legacy commands retain their existing restrictions on other source paths.
// This list describes the configured scope, not an independent license opinion.
const weeklySources = ["SEC EDGAR","US Treasury","Yahoo Finance","Wikipedia constituents",
  "Bank of England","ECB","Japan MOF","Statistics Canada","RBA","Swiss National Bank","NYU Stern"] as const;
export const weeklyPolicy = {required:weeklySources,approved:new Set<string>(weeklySources)};
