import { FileUp } from "lucide-react";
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

/** The first page: the search, then every company the app values, to filter, sort and compare. */
export function Landing({ rows, priceDate, saved }: LandingProps) {
  return (
    <div className="landing min-h-dvh bg-paper text-ink">
      <a href="#main" className="sr-only z-50 rounded-control bg-paper px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the content
      </a>
      <header className="on-shell border-b border-shell-rule bg-shell text-shell-ink">
        <div className="landing-inner flex h-14 items-center gap-6 max-[30rem]:gap-3">
          <Link href="/" aria-label="DeepValue, the first page" className="mr-auto">
            <Wordmark />
          </Link>
          <span className="flex items-center gap-2 text-shell-ink-2 max-[56rem]:hidden">
            <Flag code="us" />
            {saved} S&amp;P 500 companies · SEC EDGAR
          </span>
          <Link href="/upload" className="text-shell-ink-2 hover:text-shell-ink max-[30rem]:hidden">
            Upload
          </Link>
          <div className="[&_button]:w-auto">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="outline-none">
        <section aria-labelledby="landing-title" className="landing-hero">
          <div className="landing-inner">
            <h1 id="landing-title" className="landing-display">
              Every S&amp;P 500 valuation, <span className="text-claret">traced to its filing.</span>
            </h1>
            <p className="mt-3 max-w-[78ch] text-lead leading-relaxed text-ink-2 [text-wrap:pretty]">
              A discounted cash flow, comparables, precedents and a buyout for {saved} companies, on one set of financials from their SEC filings.
              Open one to see where every figure comes from. No sign-up, no key.
            </p>
            <div className="landing-hero-search mt-5 flex max-w-[54rem] gap-3 max-[40rem]:flex-col">
              <div className="min-w-0 flex-1">
                <CompanySearch variant="hero" />
              </div>
              <Link href="/upload" className="landing-secondary">
                <FileUp aria-hidden size={17} strokeWidth={1.75} />
                Upload an annual report
              </Link>
            </div>
          </div>
        </section>

        <div className="landing-inner pt-8">
          <Screen rows={rows} priceDate={priceDate} />
        </div>
      </main>
      <Colophon />
    </div>
  );
}
