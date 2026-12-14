// Public repository. A display-only entitlement cannot satisfy this policy.
// Changes require a reviewed source contract. No secret or runtime variable
// alone can enable redistribution or privileged release actions.
export const providers = {
  "Yahoo Finance": ["daily OHLC and splits","adjusted security and index returns","foreign closes, shares and FX"],
  "Index membership": ["effective constituents and share classes"],
  "Sovereign rates": ["BoE","ECB","MOF","BoC","RBA","Trading Economics"],
  "NYU Stern": ["premium, beta, leverage, multiple and spread vintages"],
} as const;
export const approvedPublicFeeds:ReadonlySet<string> = new Set(["SEC EDGAR","US Treasury"]);
export const requiredPublicFeeds = ["SEC EDGAR","US Treasury",...Object.keys(providers)] as const;
export const publicPolicy = {required:requiredPublicFeeds, approved:approvedPublicFeeds};
export function controls(env:NodeJS.ProcessEnv) {
  const missing = requiredPublicFeeds.filter(p=>!approvedPublicFeeds.has(p));
  return {
    live:env.REFRESH_COLLECT==="true", publish:env.REFRESH_PUBLISH==="true" && env.REFRESH_KILL==="false" && !missing.length,
    missing, paidAI:false, reportOnly:true, externalNotifications:false,
  };
}
