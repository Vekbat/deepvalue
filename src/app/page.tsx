import { TEAR_SHEET_COMPANIES } from "@/components/landing/companies";
import { Directory } from "@/components/landing/Directory";
import { Landing } from "@/components/landing/Landing";
import { PlainPage } from "@/components/shell/PlainPage";
import { universeEntry } from "@/data/universe";
import { displayName, UNIVERSE_COUNTS } from "@/data/universe/directory";
import { loadWorkspace } from "@/workspace/load";

interface PageProps {
  searchParams: Promise<{ company?: string | string[] }>;
}

/**
 * The first page: a working tear sheet of one saved company in the app's own
 * shell, the search to open any other, how the numbers are traced and checked,
 * and the directory of every company.
 */
export default async function Home({ searchParams }: PageProps) {
  const { company } = await searchParams;
  // A repeated field (?company=AAPL&company=HCA) names no one company: the default is shown.
  const requested = typeof company === "string" ? company.toUpperCase() : undefined;
  const ticker = (TEAR_SHEET_COMPANIES as readonly string[]).includes(requested ?? "") ? requested! : TEAR_SHEET_COMPANIES[0];
  const loaded = await loadWorkspace(ticker);

  if (loaded.ok) {
    const companies = TEAR_SHEET_COMPANIES.map((entry) => ({ ticker: entry, name: displayName(universeEntry(entry)?.name ?? entry) }));
    return (
      <Landing
        data={loaded.data}
        companies={companies}
        coverage={{ saved: UNIVERSE_COUNTS.saved, withNotes: UNIVERSE_COUNTS.withNotes, underReview: UNIVERSE_COUNTS.underReview, differentLens: UNIVERSE_COUNTS.differentLens }}
        directory={<Directory />}
      />
    );
  }

  // The saved data always loads; this is the page if it somehow does not: the search and the directory still work.
  return (
    <PlainPage searchFirst>
      <h1 className="text-title leading-tight font-semibold text-balance">Open a company to value it by every core method</h1>
      <p className="mt-2 mb-8 max-w-[62ch] text-ink-2">The example page could not be loaded: {loaded.failure.message}</p>
      <Directory />
    </PlainPage>
  );
}
