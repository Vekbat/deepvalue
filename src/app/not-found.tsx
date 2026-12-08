import Link from "next/link";
import { CompanySearch, ThemeToggle } from "@/components/shell/Rail";
import { DEMO_TICKERS } from "@/data/demo/companies";

/** A link that leads nowhere lands here: the search and the saved companies, in the app's own shell. */
export default function NotFound() {
  return (
    <div className="grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1">
      {/* The rail as it is on every other page: the name, the search, and at its foot the theme and the disclaimer. */}
      <nav aria-label="Valuation Toolkit" className="on-shell flex flex-col bg-shell text-shell-ink">
        <div className="flex h-16 shrink-0 items-center px-4 max-[47.5rem]:h-12">
          <Link href="/" className="text-lead font-semibold tracking-tight">
            Valuation Toolkit
          </Link>
        </div>
        <div className="px-3 pb-4 max-[47.5rem]:pb-3">
          <CompanySearch autoFocus />
        </div>
        <div className="mt-auto space-y-3 border-t border-shell-rule px-3 py-3 max-[47.5rem]:hidden">
          <ThemeToggle />
          <p className="px-2 text-note leading-snug text-shell-ink-2">Educational tool. Not investment advice.</p>
        </div>
      </nav>
      <main className="px-6 pt-6 pb-12 max-[47.5rem]:px-4 max-[47.5rem]:pt-4">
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
