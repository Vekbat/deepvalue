import type { Metadata } from "next";
import Link from "next/link";
import { DraftNotice, LegalSection, PlainPage } from "@/components/shell/PlainPage";
import { REPOSITORY_URL } from "@/site";

export const metadata: Metadata = { title: "Privacy · DeepValue" };

const link = "text-claret underline underline-offset-2 hover:no-underline";

export default function Privacy() {
  return (
    <PlainPage>
      <h1 className="text-title leading-tight font-semibold text-balance">Privacy</h1>
      <p className="mt-2 max-w-[68ch] text-lead text-ink-2">
        There are no accounts, no cookies, no analytics and no advertising. What you change stays in your browser.
      </p>
      <DraftNotice updated="Dec 10, 2026" />

      <LegalSection heading="What stays in your browser">
        <p>
          Your light or dark choice, each company&apos;s model as you leave it (assumptions, peers, deals you add), and the statements
          read from a report you upload, are kept in your browser&apos;s local storage so they are there when you come back. They are not
          sent anywhere, with one exception: when you change the share count while reviewing an uploaded report, the statements and
          the passages they were read from go to this site&apos;s server to be worked through again (no AI is used, and nothing is
          kept). &ldquo;Start again&rdquo; in a
          company&apos;s workspace removes that company&apos;s copy; clearing this site&apos;s data in your browser removes all of it.
        </p>
      </LegalSection>

      <LegalSection heading="What the server sees">
        <p>
          The address you open, which names the company. To answer it the server reads that company&apos;s filings from SEC EDGAR and, when
          a price provider is set up, its share price. Neither is told who you are. The public demo reads saved copies and asks no one.
        </p>
        <p>
          Company logos are loaded by your browser from Logo.dev&apos;s image service, by ticker. Like any image from another site, that
          request tells Logo.dev your IP address and that the image was asked for from this site; it is not told which page or company
          you are looking at beyond the logo itself, and no cookie is set by this site for it.
        </p>
        <p>
          The host keeps ordinary request logs (address requested, time, IP address, browser) under its own privacy policy. The site
          keeps no logs of its own.
        </p>
      </LegalSection>

      <LegalSection heading="Claude">
        <p>
          When the site is run with an Anthropic key, writing a memo sends the model&apos;s figures to Anthropic, reading a deal sends
          the announcement text you paste, and reading a report you upload sends the parts of its text the app reads. Anthropic returns
          the text the app shows. The statements read from a report are kept in the server&apos;s memory for a while, so the same file
          uploaded again soon after is usually not sent again; after a restart, or once enough other reports have been read, it is.
          The report itself is not saved. Without a key the site shows answers saved in advance and sends nothing.
        </p>
      </LegalSection>

      <LegalSection heading="Questions">
        <p>
          Open an issue on the{" "}
          <Link href={REPOSITORY_URL} className={link}>
            project&apos;s GitHub repository
          </Link>
          . The <Link href="/terms" className={link}>terms</Link> cover what the figures are and are not.
        </p>
      </LegalSection>
    </PlainPage>
  );
}
