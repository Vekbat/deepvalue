import Link from "next/link";
import { COMPANIES_ID } from "@/components/landing/screen";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { displayName, FEATURED, UNIVERSE_AS_OF, UNIVERSE_COUNTS } from "@/data/universe/directory";

/**
 * The featured companies as a wrapping row of tickers, and the way to the full
 * table on the first page. For pages where a company could not be opened.
 */
export function FeaturedCompanies() {
  return (
    <section aria-labelledby="featured-companies" className="mt-10 max-w-[44rem] border-t border-ink pt-3">
      <h2 id="featured-companies" className="mb-2 font-semibold">
        Featured companies
      </h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {FEATURED.map((entry) => (
          <li key={entry.ticker}>
            <Link href={`/company/${entry.ticker}`} title={displayName(entry.name)} className="flex items-center gap-1.5 text-claret underline hover:no-underline">
              <CompanyLogo ticker={entry.ticker} name={displayName(entry.name)} className="size-4" />
              {entry.ticker}
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-ink-2">
        <Link href={`/#${COMPANIES_ID}`} className="text-claret underline hover:no-underline">
          All {UNIVERSE_COUNTS.total} companies in the S&amp;P 500 on {UNIVERSE_AS_OF}, to filter and sort
        </Link>
        , {UNIVERSE_COUNTS.saved} of which open from saved data.
      </p>
    </section>
  );
}
