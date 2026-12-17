import { Notice } from "@/components/ui/Notice";
import { filingLink, noteTitle, releaseNote, type FiledRelease, type StatementBasis } from "@/data/universe/filingHolds";

/**
 * Filings the weekly refresh routed to the filed statements (an earnings release, a pending-deal filing, a filing no
 * rule covers): the company
 * publishes normally on this week's prices, and the note names each filing its figures do not yet include. A note,
 * not a hold, so it is set apart from the withheld warning by tone and wording. Shown on every view of the company page.
 */
export function FiledReleaseNotice({ releases, basis }: { releases: readonly FiledRelease[]; basis: StatementBasis }) {
  if (!releases.length) return null;
  const label = releases.every((release) => noteTitle(release.event) === "Earnings release")
    ? "Earnings release on filed statements" : "SEC filing on filed statements";
  return (
    <section className="mb-4 max-w-[85ch]" aria-label={label} data-filed-release={releases[0]!.ticker}>
      <Notice tone="info">
        <ul className={releases.length > 1 ? "list-disc pl-5" : undefined}>
          {releases.map((release) => (
            <li key={release.symbol + release.event.accession}>
              {releaseNote(release, basis)}{" "}
              <a href={filingLink(release.event)} className="text-claret underline underline-offset-2" rel="noopener noreferrer">
                {noteTitle(release.event) === "Earnings release" ? "Open the release on SEC EDGAR" : "Open the filing on SEC EDGAR"}
              </a>
            </li>
          ))}
        </ul>
      </Notice>
    </section>
  );
}
