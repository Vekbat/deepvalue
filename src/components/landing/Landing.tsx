import Link from "next/link";
import { CompanySearch, LegalLinks, ThemeToggle } from "@/components/shell/Rail";
import { Wordmark } from "@/components/shell/Wordmark";
import { Flag } from "./Flag";
import { Screen } from "./CompanyScreen";
import type { ScreenRow } from "./screen";

/** How it is built, in three short columns, then the disclaimer and the credits. */
function Colophon() {
  return (
    <footer className="landing-band">
      <div className="landing-inner">
        <div className="grid grid-cols-3 gap-8 max-[68.75rem]:grid-cols-1 max-[68.75rem]:gap-5">
          <div>
            <h2 className="font-semibold">The figures</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              Statements come from SEC EDGAR&apos;s XBRL data, mapped to one statement model with the filing, tag and period of every line kept.
              Reference rates come from the US Treasury, central banks and Aswath Damodaran&apos;s published data sets, each with its date.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">The models</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              The DCF, buyout, comparables, precedents and football field are pure TypeScript functions with no network and no clock, so every
              result can be tested and every edit recomputes all of them at once, in all three cases.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">Claude</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              Claude reads a company&apos;s statements from its uploaded annual report, reads deal terms from announcements and writes a memo from
              the model&apos;s results, on the server. None is trusted as given: code checks every figure against its source before it is used.
            </p>
          </div>
        </div>
        <div className="mt-10 border-t border-rule pt-4 text-note text-ink-3">
          <p className="[text-wrap:pretty]">
            An educational tool, not investment advice. Figures are from public filings and may contain errors; check them against the filings
            before relying on them.{" "}
            <a href="https://logo.dev" className="underline underline-offset-2 hover:text-ink-2">
              Logos provided by Logo.dev
            </a>
            ; they identify the companies whose filings are read and imply no affiliation or endorsement.
          </p>
          <LegalLinks className="mt-2 text-ink-3" />
          {/* On a phone the bar has no room for these. */}
          <div className="mt-3 flex items-center gap-4 min-[40rem]:hidden">
            <div className="on-shell w-fit rounded-control bg-shell">
              <ThemeToggle />
            </div>
            <Link href="/upload" className="font-semibold text-ink-2 underline underline-offset-2 hover:text-ink">
              Upload a report
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

interface LandingProps {
  /** Every company in the index, as a row of the table. */
  rows: ScreenRow[];
  /** The day the saved prices are from. */
  priceDate: string | null;
  /** How many companies open. */
  saved: number;
}

/** The first page: a bar with the search, then every company the app values, as a map to filter, zoom and compare. */
export function Landing({ rows, priceDate, saved }: LandingProps) {
  return (
    <div className="landing min-h-dvh bg-paper text-ink">
      <a href="#main" className="sr-only z-50 rounded-control bg-paper px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the content
      </a>
      <header className="on-shell sticky top-0 z-30 border-b border-shell-rule bg-shell text-shell-ink">
        <div className="landing-inner flex h-14 items-center gap-6 max-[40rem]:gap-3">
          <Link href="/" aria-label="DeepValue, the first page" className="shrink-0">
            <Wordmark />
          </Link>
          <div className="w-full max-w-[26rem] min-w-0 flex-1">
            <CompanySearch />
          </div>
          <span className="ml-auto flex items-center gap-2 text-shell-ink-2 max-[68.75rem]:hidden">
            <Flag code="us" />
            {saved} S&amp;P 500 companies · SEC EDGAR
          </span>
          <Link href="/upload" className="text-shell-ink-2 hover:text-shell-ink max-[40rem]:hidden max-[68.75rem]:ml-auto">
            Upload a report
          </Link>
          <div className="shrink-0 [&_button]:w-auto max-[40rem]:hidden">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="outline-none">
        <h1 className="sr-only">DeepValue: every S&amp;P 500 valuation, traced to its filing</h1>
        <div className="landing-inner pt-6">
          <Screen rows={rows} priceDate={priceDate} />
        </div>
      </main>
      <Colophon />
    </div>
  );
}
