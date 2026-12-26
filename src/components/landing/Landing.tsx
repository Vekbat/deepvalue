import Link from "next/link";
import { MarketHeader, LegalLinks } from "@/components/shell/Rail";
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
            <h2 className="font-semibold">AI research</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              AI extracts financial statements from uploaded reports, reads deal terms from announcements and drafts memos from valuation
              results. DeepValue checks the figures against the submitted text or the model inputs.
            </p>
          </div>
        </div>
        <div className="mt-10 border-t border-rule pt-4 text-note text-ink-3">
          <p className="[text-wrap:pretty]">
            An educational tool, not investment advice.{" "}
            <a href="https://logo.dev" className="underline underline-offset-2 hover:text-ink-2">
              Logos provided by Logo.dev
            </a>
            . Logos identify the companies and imply no affiliation or endorsement.
          </p>
          <LegalLinks className="mt-2 text-ink-3" />
          <div className="mt-3 min-[40rem]:hidden">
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
  /** What to say while the index has changed since the list was taken, or null. */
  indexNote: string | null;
}

/** The first page: a bar with the search, then every company the app values, as a map to filter, zoom and compare. */
export function Landing({ rows, priceDate, saved, indexNote }: LandingProps) {
  return (
    <div className="landing min-h-dvh bg-paper text-ink">
      <a href="#main" className="sr-only z-50 rounded-control bg-paper px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the content
      </a>
      <MarketHeader />
      <main id="main" tabIndex={-1} className="outline-none">
        <div className="landing-inner pt-6">
          <Screen rows={rows} priceDate={priceDate} />
          <div className="mb-6 text-note text-ink-2">
            <p>{saved} S&amp;P 500 companies · SEC EDGAR · Saved base cases</p>
            {indexNote && <p data-index-note className="mt-1 max-w-[44rem]">{indexNote}</p>}
          </div>
        </div>
      </main>
      <Colophon />
    </div>
  );
}
