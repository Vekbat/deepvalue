import Link from "next/link";
import { CompanySearch } from "@/components/shell/Rail";
import { demoIndex } from "@/data/providers/demo";

/** The start screen: find a company, or open one of the saved ones. */
export default async function Home() {
  const companies = await demoIndex();

  return (
    <div className="grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)] max-[760px]:grid-cols-1">
      <div className="on-shell bg-shell px-3 py-4 text-shell-ink max-[760px]:py-3">
        <p className="mb-4 px-1 text-lead font-semibold tracking-tight">Valuation Toolkit</p>
        <CompanySearch autoFocus />
        <p className="mt-6 px-1 text-note leading-snug text-shell-ink-2 max-[760px]:mt-3">
          Educational tool. Not investment advice.
        </p>
      </div>

      <main className="px-8 py-12 max-[760px]:px-4 max-[760px]:py-8">
        <h1 className="max-w-[26ch] text-title leading-tight font-semibold text-balance">
          Value a company by every core method, with every number traced to its source
        </h1>
        <p className="mt-3 max-w-[62ch] text-lead text-ink-2">
          Search for a US-listed company to open its statements, a discounted cash flow and a leveraged buyout, all
          on the same financials. Each figure links to the SEC filing it was reported in, or shows how it was derived.
        </p>

        <h2 className="mt-10 border-t border-ink pt-3 font-semibold">Companies with saved data</h2>
        <p className="mt-0.5 mb-3 text-ink-2">These open at once, with no key and no connection to the SEC.</p>
        <ul className="grid max-w-[60rem] grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-x-8">
          {companies.map((company) => (
            <li key={company.ticker} className="border-b border-rule">
              <Link
                href={`/company/${company.ticker}`}
                className="grid h-8 grid-cols-[3.75rem_1fr] items-center gap-2 hover:bg-panel"
              >
                <span className="font-semibold text-claret">{company.ticker}</span>
                <span className="truncate text-ink-2">{company.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
