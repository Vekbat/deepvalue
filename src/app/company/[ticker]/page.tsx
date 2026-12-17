import { reviewedAsOf } from "@/workspace/researchIndex";
import { datedMemoFor, savedMemoFor } from "@/workspace/savedMemos";
import type { Metadata } from "next";
import Link from "next/link";
import { CoverageProvider, type CompanyCoverage } from "@/components/shell/Coverage";
import { FeaturedCompanies } from "@/components/shell/FeaturedCompanies";
import { PlainPage } from "@/components/shell/PlainPage";
import { CompanyWorkspace } from "@/components/workspace/CompanyWorkspace";
import { universeEntry, type UniverseEntry } from "@/data/universe";
import { displayName, lensNote, UNIVERSE_AS_OF } from "@/data/universe/directory";
import { lowerFirst } from "@/workspace/lens";

/** The ticker in the address, decoded; a malformed escape ("%E0%A4%A") is kept as typed, for the invalid-ticker page. */
function decodeTicker(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
import { loadCompany, type LoadFailure } from "@/workspace/load";

interface PageProps {
  params: Promise<{ ticker: string }>;
  searchParams: Promise<{ view?: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { ticker } = await params;
  return { title: `${decodeTicker(ticker).toUpperCase()} · DeepValue` };
}

const FAILURE_HEADING: Record<LoadFailure["kind"], string> = {
  "invalid-ticker": "That is not a ticker symbol",
  "not-found": "No company with that ticker",
  "not-saved": "This company is not saved on this site",
  unsupported: "This company cannot be loaded",
  "rate-limited": "The SEC is limiting requests",
  unavailable: "The data source could not be reached",
  error: "This company could not be loaded",
};

const FAILURE_NEXT_STEP: Record<LoadFailure["kind"], string> = {
  "invalid-ticker": "Search by ticker or by company name.",
  "not-found": "Check the symbol, or search by company name.",
  "not-saved": "Open one of the featured companies below, or upload a company's annual report to value it.",
  unsupported: "Companies that file under US accounting rules with the SEC can be loaded. Try another.",
  "rate-limited": "Wait a minute and reload. The featured companies below open without the SEC.",
  unavailable: "Check the connection and reload. The featured companies below open without it.",
  error: "Reload to try again, or open one of the featured companies below.",
};

const link = "text-claret underline hover:no-underline";

function CompanyUnavailable({ failure }: { failure: LoadFailure }) {
  return (
    <PlainPage searchFirst>
      <h1 className="text-title leading-tight font-semibold text-balance">{FAILURE_HEADING[failure.kind]}</h1>
      <p className="mt-2 max-w-[60ch] text-lead text-ink-2">{failure.message}</p>
      <p className="mt-1 max-w-[60ch] text-ink-2">{FAILURE_NEXT_STEP[failure.kind]}</p>
      {failure.kind === "not-saved" && (
        <p className="mt-3">
          <Link href="/upload" className={link}>
            Upload a company&rsquo;s annual report
          </Link>
        </p>
      )}
      <FeaturedCompanies />
    </PlainPage>
  );
}

/** "A bank or lender: valued on ..." follows "JPMorgan Chase & Co. (JPM) is". */
const asPredicate = (reason: string): string => lowerFirst(reason);

/**
 * A member of the index that is listed but does not open: one these models do
 * not fit, with the reason, or one whose data is still being saved and checked.
 */
function CompanyNotOpen({ entry }: { entry: UniverseEntry }) {
  const name = displayName(entry.name);
  const notCovered = entry.state === "not-covered";
  const industry = [entry.group, entry.gicsSector].filter((part): part is string => Boolean(part)).join(", ");
  const filings = `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(entry.cik)}&type=10-K`;
  return (
    <PlainPage>
      <h1 className="text-title leading-tight font-semibold text-balance">
        {notCovered ? `There is no model for ${name}` : `${name} is not ready to open yet`}
      </h1>
      <p className="mt-2 max-w-[60ch] text-lead text-ink-2">
        {notCovered
          ? entry.reason
            ? `${name} (${entry.ticker}) is ${asPredicate(entry.reason)}`
            : `${name} (${entry.ticker}) is a member of the S&P 500 index that these models do not cover.`
          : `${name} (${entry.ticker}) is a member of the S&P 500 index. Its data is being prepared: its statements are being saved from its SEC filings and checked, and it opens here once it passes the same checks as every other company.`}
      </p>
      <p className="mt-2 max-w-[60ch] text-ink-2">
        {notCovered
          ? "The DCF, the buyout and the comparables here value a company on its cash flow, EBITDA and net debt, so a value from them would mislead. It is listed so you can find it, and it does not open."
          : "Until then, search for another company or open one of the featured ones below."}
      </p>
      <dl className="mt-4 grid max-w-[60ch] grid-cols-[7rem_minmax(0,1fr)] border-t border-rule text-ink-2 [&>dd]:border-b [&>dd]:border-rule [&>dd]:py-1.5 [&>dt]:border-b [&>dt]:border-rule [&>dt]:py-1.5">
        <dt>Ticker</dt>
        <dd className="font-semibold text-ink">{entry.ticker}</dd>
        {industry && (
          <>
            <dt>Industry</dt>
            <dd className="text-ink">{industry}</dd>
          </>
        )}
        <dt>Index</dt>
        <dd className="text-ink">A member of the S&amp;P&nbsp;500 index on <span className="whitespace-nowrap">{UNIVERSE_AS_OF}</span></dd>
        <dt>Filings</dt>
        <dd>
          <a href={filings} className={link} rel="noopener noreferrer">
            Its annual reports on SEC EDGAR
          </a>
        </dd>
      </dl>
      <FeaturedCompanies />
    </PlainPage>
  );
}

export default async function CompanyPage({ params, searchParams }: PageProps) {
  const [{ ticker }, { view }] = await Promise.all([params, searchParams]);
  const result = await loadCompany(ticker);
  if (!result.ok) {
    // On saved data, a member of the index that does not open says why instead of failing.
    const entry = result.failure.kind === "not-saved" ? universeEntry(decodeTicker(ticker)) : null;
    if (entry && (entry.state === "not-covered" || entry.state === "pending")) return <CompanyNotOpen entry={entry} />;
    return <CompanyUnavailable failure={result.failure} />;
  }
  // Send only this issuer's reviewed memo, with the evidence it was written
  // from. The Memo tab shows it only while the model on screen still produces
  // that evidence, and otherwise the current model brief. A separate dated
  // historical note crosses the boundary by its date alone.
  const { ticker: symbol, cik } = result.data.company.identity;
  result.data.reviewedAsOf = reviewedAsOf(symbol, cik);
  // A held issuer's reviewed memo, and the evidence it was written from, describe a valuation that is not published.
  const held = result.kind === "operating" ? Boolean(result.data.lens?.filingHold) : Boolean(result.data.filingHold);
  result.data.savedMemo = held ? undefined : await savedMemoFor(symbol).catch(() => undefined);
  // Once the evidence has moved on, the reviewed memo as dated research beneath the live brief, or why it is being
  // refreshed. Never for a held issuer: its page keeps no reviewed memo and states no value beyond the held one. Only
  // for the issuer the memo is about, by CIK: a ticker given to another company shows none.
  const dated = held ? undefined : await datedMemoFor(symbol, cik).catch(() => undefined);
  if (dated && "dated" in dated) result.data.datedMemo = dated.dated;
  if (dated && "refresh" in dated) result.data.memoRefresh = dated.refresh;
  // A saved company valued on a different lens says so in the company bar, with why.
  const entry = universeEntry(decodeTicker(ticker));
  const note = entry ? lensNote(entry) : null;
  const coverage: CompanyCoverage | null = entry ? { state: entry.state, lens: note && entry.lens ? { reason: entry.lens, note } : null } : null;
  return (
    <CoverageProvider coverage={coverage}>
      <CompanyWorkspace result={result} initialView={view ?? ""} />
    </CoverageProvider>
  );
}
