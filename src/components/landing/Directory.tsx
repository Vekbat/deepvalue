import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Exhibit } from "@/components/ui/Exhibit";
import { hasSnapshot, type UniverseEntry } from "@/data/universe";
import { availabilityNote, displayName, lensNote, reviewNote, sectors, UNIVERSE_AS_OF, UNIVERSE_COUNTS, type UniverseCounts } from "@/data/universe/directory";

/** The anchor the not-found and company pages link to. */
export const DIRECTORY_ID = "directory";

/**
 * What a sector holds, in words: "77 companies: 3 open, 50 not covered, 24 being prepared", with how many of those
 * that open are valued on a different lens: "30 companies, all open, 30 on a different lens".
 */
function sectorCounts(counts: UniverseCounts): string {
  const total = `${counts.total} ${counts.total === 1 ? "company" : "companies"}`;
  const lens = counts.differentLens > 0 ? `${counts.differentLens} on a different lens` : null;
  if (counts.saved === counts.total) return [counts.total === 1 ? `${total}, open` : `${total}, all open`, lens].filter(Boolean).join(", ");
  const parts = [`${counts.saved} open`];
  if (lens) parts.push(lens);
  if (counts.notCovered > 0) parts.push(`${counts.notCovered} not covered`);
  if (counts.pending > 0) parts.push(`${counts.pending} being prepared`);
  return `${total}: ${parts.join(", ")}`;
}

function DirectoryRow({ entry }: { entry: UniverseEntry }) {
  const name = displayName(entry.name);
  if (hasSnapshot(entry)) {
    // Under review, or valued on a different lens: a second line says which, in words.
    const review = reviewNote(entry) ?? lensNote(entry);
    return (
      <li className="border-b border-rule">
        <Link href={`/company/${entry.ticker}`} className={`grid min-h-8 grid-cols-[3.75rem_minmax(0,1fr)] gap-2 hover:bg-panel ${review ? "items-baseline py-1.5" : "items-center"}`}>
          <span className="font-semibold text-claret">{entry.ticker}</span>
          {review ? (
            // Opens like any other; the second line says its default figures are under review, in words.
            <span className="min-w-0">
              <span className="block truncate text-ink-2">{name}</span>
              <span className="block text-note leading-snug text-ink-3">{review}</span>
            </span>
          ) : (
            <span className="truncate text-ink-2">{name}</span>
          )}
        </Link>
      </li>
    );
  }
  // Listed so the reader can find it, but not a link: the words say why it does not open.
  return (
    <li className="grid grid-cols-[3.75rem_minmax(0,1fr)] items-baseline gap-2 border-b border-rule py-1.5 text-ink-3">
      <span className="font-semibold">{entry.ticker}</span>
      <span className="min-w-0">
        <span className="block truncate">{name}</span>
        <span className="block text-note leading-snug">{availabilityNote(entry)}</span>
      </span>
    </li>
  );
}

const LIST = "columns-[17rem] gap-x-8 pl-5 max-[47.5rem]:pl-0 [&>li]:break-inside-avoid";

/**
 * A sector's companies in alphabetical order, in columns so the names run down before they cross. Those valued on a
 * different lens (regulated utilities, managed care, captive finance) follow in a group of their own, under a heading
 * that says what the lens is, each with what it is valued on.
 */
function SectorList({ entries }: { entries: readonly UniverseEntry[] }) {
  const lensed = entries.filter((entry) => entry.state === "covered-different-lens");
  const rest = entries.filter((entry) => entry.state !== "covered-different-lens");
  return (
    <div className="pb-4">
      {rest.length > 0 && (
        <ul className={LIST}>
          {rest.map((entry) => (
            <DirectoryRow key={entry.ticker} entry={entry} />
          ))}
        </ul>
      )}
      {lensed.length > 0 && (
        <>
          <p className={`pl-5 text-note leading-snug text-ink-2 max-[47.5rem]:pl-0 ${rest.length > 0 ? "mt-3" : "mt-1"} mb-1`}>
            <span className="font-semibold text-ink">Valued on a different lens.</span> These open with the comparables leading and the DCF beside them: a
            cash flow forecast is not how their value is set.
          </p>
          <ul className={LIST}>
            {lensed.map((entry) => (
              <DirectoryRow key={entry.ticker} entry={entry} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * Every member of the index the app knows of, by sector: those that open are
 * links, those that do not say why in words. Native disclosures, so it needs no
 * script and the browser's find opens the sector a name is in.
 */
export function Directory() {
  const counts = UNIVERSE_COUNTS;
  const groups = sectors();
  const opens =
    counts.saved === counts.total
      ? `All ${counts.total} members of the S&P\u00a0500 index open at once`
      : `${counts.saved} of the ${counts.total} members of the S&P\u00a0500 index open at once`;
  const rest = [
    counts.pending > 0 ? `${counts.pending} are being prepared` : null,
    counts.notCovered > 0 ? `${counts.notCovered} are not covered, each listed with the reason` : null,
  ].filter((part): part is string => part !== null);

  return (
    <Exhibit
      id={DIRECTORY_ID}
      title={`${opens}, with no key and no connection to the SEC`}
      description={
        <>
          By sector, as the index stood on {UNIVERSE_AS_OF}.
          {counts.differentLens > 0
            ? ` ${counts.differentLens} of those that open are valued on a different lens (regulated utilities, managed care, captive finance), the comparables leading.`
            : ""}
          {rest.length > 0 ? ` Of the rest, ${rest.join(" and ")}.` : ""} Each company that opens
          has its statements and a saved share price. To value a company that is not here,{" "}
          <Link href="/upload" className="text-claret underline underline-offset-2 hover:no-underline">
            upload its accounts
          </Link>
          .
        </>
      }
      source={`Source: members of the S&P 500 index on ${UNIVERSE_AS_OF}; each company's statements from SEC EDGAR and its share price, saved, with dates on its page. DeepValue is not affiliated with S&P Dow Jones Indices.`}
    >
      <div className="max-w-[60rem] border-t border-rule">
        {groups.map((group) => (
          <details key={group.sector} className="group border-b border-rule">
            <summary className="flex min-h-8 cursor-pointer list-none items-baseline py-1.5 pr-2 hover:bg-panel [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden size={13} strokeWidth={1.75} className="relative top-[2px] mr-1.5 shrink-0 text-ink-2 group-open:rotate-90" />
              <span className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-semibold text-ink">{group.sector}</span>
                <span className="text-ink-2">{sectorCounts(group.counts)}</span>
              </span>
            </summary>
            <SectorList entries={group.entries} />
          </details>
        ))}
      </div>
    </Exhibit>
  );
}
