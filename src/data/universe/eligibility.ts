import type { CompanyFinancials } from "@/data/model";
import affiliates from "../reference/affiliateReview.json";
import { ltmBasisChecks } from "./checks";
import { limitations, transactionNote } from "./transactionNotes";

/** True when trailing statements span a structural business separation or held-for-sale divestiture,
 * so multi-year historical returns and current capital structure belong to different perimeters. */
export function hasSeparatedPerimeter(company: CompanyFinancials): boolean {
  return ltmBasisChecks(company).length > 0;
}

/** A cross-section must use trailing results for the same business and a usable close.
 * Two quarters of age is a stop for the US quarterly reporters in the saved universe.
 * New filings clear the stop automatically once their periods have been reconciled.
 */
export function basisIssue(company: CompanyFinancials, asOf?: string | null): string | undefined {
  const mixed = ltmBasisChecks(company)[0];
  if (mixed) return mixed.reason;
  const end = company.ltm.incomeStatement?.date ?? company.annual.incomeStatements.at(-1)?.date;
  if (!end || !asOf) return;
  if (end > asOf || company.filings.some(f => f.filed > asOf)) {
    return "The statements include information published after the selected close. Choose a matching filing and price.";
  }
  if (limitations[company.identity.ticker]?.withhold) {
    const reason = transactionNote(company, asOf);
    if (reason) return reason;
  }
  if (company.identity.ticker === "NVDA" && asOf >= "2026-11-17" && end < "2026-10-25") {
    return "October results were released on November 17. The saved statements still end in July. Trailing sales through October were $361.808bn. The next 10-Q was filed after this close.";
  }
  if (company.quarterly.incomeStatements.length && Date.parse(asOf) - Date.parse(end) > 183 * 86400000) {
    return `Trailing results end on ${end}, over two quarters before the ${asOf} close. Reconcile the missing periods before comparing values.`;
  }
}

/** A standard tag alone does not establish that income from the affiliate
 * sits outside reported EBIT or that its carrying value can be realized. */
export function affiliateReview(company: CompanyFinancials): string | undefined {
  const sheet = company.ltm.balanceSheet;
  const flag = affiliates[company.identity.ticker as keyof typeof affiliates];
  if (!flag || company.currency !== "USD" || sheet?.date !== flag.date ||
      !company.filings.some(f => f.accession === flag.accn) ||
      sheet.equityMethodInvestments?.value || sheet.longTermInvestments?.value) return;
  return "Affiliate review. The filing reports $" + (flag.usd / 1e6).toLocaleString("en-US", { maximumFractionDigits: 3 })
    + "m under InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures (" + flag.accn + "). "
    + "No separate value was added. Check the income included in EBIT and the ownership notes before adjusting the equity bridge.";
}
