import Link from "next/link";
import { MarketHeader, LegalLinks } from "@/components/shell/Rail";
import { Screen } from "./CompanyScreen";
import type { ScreenRow } from "./screen";

/** How it is built, in three short columns, then the disclaimer and the credits. */
function Colophon({ saved }: { saved: number }) {
  return (
    <footer className="landing-band">
      <div className="landing-inner">
        <div className="grid grid-cols-3 gap-8 max-[68.75rem]:grid-cols-1 max-[68.75rem]:gap-5">
          <div>
            <h2 className="font-semibold">Traceable SEC EDGAR &amp; reference data</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              Explore saved financials for {saved} S&amp;P 500 companies. Trace reported figures to the SEC filing, XBRL tag and period.
              Check the dates on market prices, US Treasury rates and Aswath Damodaran&apos;s risk data.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">Deterministic models &amp; editable Excel export</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              Run DCF, trading comps, precedent transactions and LBO models, or use dedicated bank, insurer, REIT and sum-of-the-parts
              (SOTP) models. Export assumptions and results to editable, formula-linked .xlsx workbooks.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">Evidence-checked AI</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              Claude extracts financial statements from annual reports and deal terms from announcements. DeepValue checks the figures
              against the source text and verifies the numbers in Claude&apos;s investment memos against model outputs.
            </p>
          </div>
        </div>
        <div className="mt-10 border-t border-rule pt-4 text-note text-ink-3">
          <p className="[text-wrap:pretty]">
            For education only. This is not investment advice. Check figures against the original filings before relying on them.{" "}
            <a href="https://logo.dev" className="underline underline-offset-2 hover:text-ink-2">
              Logos provided by Logo.dev
            </a>
            . Company logos imply no affiliation or endorsement.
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
}

/** The first page: a bar with the search, then every company the app values, as a map to filter, zoom and compare. */
export function Landing({ rows, priceDate, saved }: LandingProps) {
  return (
    <div className="landing min-h-dvh bg-paper text-ink">
      <a href="#main" className="sr-only z-50 rounded-control bg-paper px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the content
      </a>
      <MarketHeader />
      <main id="main" tabIndex={-1} className="outline-none">
        <div className="landing-inner">
          <Screen rows={rows} priceDate={priceDate} />
        </div>
      </main>
      <Colophon saved={saved} />
    </div>
  );
}
