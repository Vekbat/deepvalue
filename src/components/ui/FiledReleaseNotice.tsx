import { Notice } from "@/components/ui/Notice";
import { filingLink, releaseNote, type FiledRelease, type StatementBasis } from "@/data/universe/filingHolds";

/**
 * Earnings releases the weekly refresh routed to the filed statements: the company publishes normally on this week's
 * prices, and the note names each release its figures do not yet include. A note, not a hold, so it is set apart from
 * the withheld warning by tone and wording. Shown on every view of the company page.
 */
export function FiledReleaseNotice({ releases, basis }: { releases: readonly FiledRelease[]; basis: StatementBasis }) {
  if (!releases.length) return null;
  return (
    <section className="mb-4 max-w-[85ch]" aria-label="Earnings release not yet reflected" data-filed-release={releases[0]!.ticker}>
      <Notice tone="info">
        <ul className={releases.length > 1 ? "list-disc pl-5" : undefined}>
          {releases.map((release) => (
            <li key={release.symbol + release.event.accession}>
              {releaseNote(release, basis)}{" "}
              <a href={filingLink(release.event)} className="text-claret underline underline-offset-2" rel="noopener noreferrer">
                Open the release on SEC EDGAR
              </a>
            </li>
          ))}
        </ul>
      </Notice>
    </section>
  );
}
