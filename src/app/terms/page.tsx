import type { Metadata } from "next";
import Link from "next/link";
import { DraftNotice, LegalSection, PlainPage } from "@/components/shell/PlainPage";
import { REPOSITORY_URL } from "@/site";

export const metadata: Metadata = { title: "Terms · DeepValue" };

const link = "text-claret underline underline-offset-2 hover:no-underline";

export default function Terms() {
  return (
    <PlainPage>
      <h1 className="text-title leading-tight font-semibold text-balance">Terms of use</h1>
      <p className="mt-2 max-w-[68ch] text-lead text-ink-2">
        An educational tool for learning how companies are valued. Use it to learn and to check your own work, not to make investment
        decisions.
      </p>
      <DraftNotice updated="Dec 13, 2026" />

      <LegalSection heading="Not advice">
        <p>
          Nothing here is investment, financial, tax, legal or accounting advice, or an offer or recommendation to buy or sell any
          security. A value the models produce follows from the assumptions in front of it; change them and the value changes.
        </p>
      </LegalSection>

      <LegalSection heading="Data and valuation methods">
        <p>
          DeepValue maps financial statements from SEC filings to a common format. Each saved share price has a source and a date.
          Select a figure in the workspace to see its source, assumptions or calculation.
        </p>
      </LegalSection>

      <LegalSection heading="Other people's data">
        <p>
          Filings are public records from SEC EDGAR. Share prices come from Financial Modeling Prep and Yahoo Finance and remain theirs;
          they are shown for illustration. Do not use the site to send automated traffic to the SEC or to these providers.
        </p>
        <p>
          The companies listed are the members of the S&amp;P 500 index on a stated date. DeepValue is not affiliated with S&amp;P Dow Jones
          Indices.
        </p>
      </LegalSection>

      <LegalSection heading="No warranty">
        <p>
          The site and its code are provided as they are, without warranty of any kind, and no one involved is liable for any loss from
          using them. The code is open under the MIT licence, in the{" "}
          <Link href={REPOSITORY_URL} className={link}>
            project&apos;s GitHub repository
          </Link>
          . See also the <Link href="/privacy" className={link}>privacy page</Link>.
        </p>
      </LegalSection>
    </PlainPage>
  );
}
