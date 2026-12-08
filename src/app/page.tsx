import { TEAR_SHEET_COMPANIES } from "@/components/landing/companies";
import { Landing } from "@/components/landing/Landing";
import { CompanySearch } from "@/components/shell/Rail";
import { demoIndex } from "@/data/providers/demo";
import { loadWorkspace } from "@/workspace/load";
import { Wordmark } from "@/components/shell/Wordmark";
import Link from "next/link";

interface PageProps {
  searchParams: Promise<{ company?: string }>;
}

/**
 * The first page: a working tear sheet of one saved company in the app's own
 * shell, the search to open any other, and how the numbers are traced and checked.
 */
export default async function Home({ searchParams }: PageProps) {
  const { company } = await searchParams;
  const requested = company?.toUpperCase();
  const ticker = (TEAR_SHEET_COMPANIES as readonly string[]).includes(requested ?? "") ? requested! : TEAR_SHEET_COMPANIES[0];
  const [loaded, companies] = await Promise.all([loadWorkspace(ticker), demoIndex()]);

  if (loaded.ok) return <Landing data={loaded.data} companies={companies} />;

  // The saved data always loads; this is the page if it somehow does not: the search and the list still work.
  return (
    <div className="grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1">
      <div className="on-shell bg-shell px-3 py-4 text-shell-ink">
        <p className="mb-4 px-1">
          <Wordmark />
        </p>
        <CompanySearch autoFocus />
      </div>
      <main className="px-8 py-12 max-[47.5rem]:px-4">
        <h1 className="text-title font-semibold text-balance">Open a company to value it by every core method</h1>
        <p className="mt-2 max-w-[62ch] text-ink-2">The example page could not be loaded: {loaded.failure.message}</p>
        <ul className="mt-6 grid max-w-[60rem] grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-x-8">
          {companies.map((entry) => (
            <li key={entry.ticker} className="border-b border-rule">
              <Link href={`/company/${entry.ticker}`} className="grid h-8 grid-cols-[3.75rem_1fr] items-center gap-2 hover:bg-panel">
                <span className="font-semibold text-claret">{entry.ticker}</span>
                <span className="truncate text-ink-2">{entry.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
