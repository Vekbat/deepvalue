import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/shell/Wordmark";
import { CompanySearch } from "@/components/shell/Rail";
import { Workspace } from "@/components/workspace/Workspace";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { loadWorkspace, type LoadFailure } from "@/workspace/load";

interface PageProps {
  params: Promise<{ ticker: string }>;
  searchParams: Promise<{ view?: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { ticker } = await params;
  return { title: `${decodeURIComponent(ticker).toUpperCase()} · DeepValue` };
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
  "not-saved": "Open one of the saved companies below, or upload a company's annual report to value it.",
  unsupported: "Companies that file under US accounting rules with the SEC can be loaded. Try another.",
  "rate-limited": "Wait a minute and reload. The saved companies below open without the SEC.",
  unavailable: "Check the connection and reload. The saved companies below open without it.",
  error: "Reload to try again, or open one of the saved companies below.",
};

function CompanyUnavailable({ failure }: { failure: LoadFailure }) {
  return (
    <div className="grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1">
      <div className="on-shell bg-shell px-3 py-4 text-shell-ink max-[47.5rem]:py-3">
        <Link href="/" aria-label="DeepValue, the first page" className="mb-4 block px-1">
          <Wordmark />
        </Link>
        <CompanySearch autoFocus />
      </div>
      <main className="px-8 py-12 max-[47.5rem]:px-4 max-[47.5rem]:py-8">
        <h1 className="text-title font-semibold text-balance">{FAILURE_HEADING[failure.kind]}</h1>
        <p className="mt-2 max-w-[60ch] text-lead text-ink-2">{failure.message}</p>
        <p className="mt-1 max-w-[60ch] text-ink-2">{FAILURE_NEXT_STEP[failure.kind]}</p>
        {failure.kind === "not-saved" && (
          <p className="mt-3">
            <Link href="/upload" className="text-claret underline hover:no-underline">
              Upload a company&rsquo;s annual report
            </Link>
          </p>
        )}

        <h2 className="mt-10 mb-2 border-t border-ink pt-3 font-semibold">Companies with saved data</h2>
        <ul className="flex max-w-[44rem] flex-wrap gap-x-4 gap-y-1">
          {DEMO_TICKERS.map((ticker) => (
            <li key={ticker}>
              <Link href={`/company/${ticker}`} className="text-claret underline hover:no-underline">
                {ticker}
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}

export default async function CompanyPage({ params, searchParams }: PageProps) {
  const [{ ticker }, { view }] = await Promise.all([params, searchParams]);
  const result = await loadWorkspace(ticker);
  if (!result.ok) return <CompanyUnavailable failure={result.failure} />;
  return <Workspace data={result.data} initialView={view ?? ""} />;
}
