import Link from "next/link";
import { CompanySearch } from "@/components/shell/Rail";
import { DEMO_TICKERS } from "@/data/demo/companies";

/** A link that leads nowhere lands here: the search and the saved companies, in the app's own shell. */
export default function NotFound() {
  return (
    <div className="grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1">
      <div className="on-shell bg-shell px-3 py-4 text-shell-ink max-[47.5rem]:py-3">
        <Link href="/" className="mb-4 block px-1 text-lead font-semibold tracking-tight">
          Valuation Toolkit
        </Link>
        <CompanySearch autoFocus />
      </div>
      <main className="px-8 py-12 max-[47.5rem]:px-4 max-[47.5rem]:py-8">
        <h1 className="text-title leading-tight font-semibold text-balance">There is no page at this address</h1>
        <p className="mt-2 max-w-[60ch] text-lead text-ink-2">
          The link may be old, or a company&apos;s address may have a typo in its ticker. Search for the company, open one of the saved
          ones below, or go back to <Link href="/" className="text-claret underline hover:no-underline">the first page</Link>.
        </p>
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
