import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { ExhibitNote } from "@/workspace/caveats";

interface ExhibitProps {
  /** The takeaway, as a sentence. It is computed from the exhibit's own data; its figures may be selectable. */
  title: ReactNode;
  /** What the exhibit shows, when the title alone does not say. */
  description?: ReactNode;
  /** On a phone a lead exhibit's description folds behind this line, so the figure still starts high: "What FFO and NAV are". */
  descriptionSummary?: string;
  /** Controls that act on this exhibit, set to the right of the title. */
  actions?: ReactNode;
  /** Where the figures come from. Every exhibit states its sources at its foot. */
  source: ReactNode;
  /** Notes keyed to the reference marks on the rows above, printed at the foot. */
  notes?: ExhibitNote[];
  /** The first exhibit of a view: its title is the view's headline. */
  lead?: boolean;
  /** An anchor, for a view's index of its exhibits. */
  id?: string;
  children: ReactNode;
}

/**
 * One page of the book: a takeaway for a title, the evidence beneath it, and
 * its sources at the foot. A long word in the title, description, notes or
 * source (an XBRL tag, an accession number, an address) wraps anywhere rather
 * than push the page wider on a phone; the evidence (tables of figures that
 * never break) is left as it is, since the property is inherited.
 */
export function Exhibit({ title, description, descriptionSummary = "What this shows", actions, source, notes, lead, id, children }: ExhibitProps) {
  return (
    <section id={id} className="scroll-mt-[calc(var(--sheet-sticky-top,0px)+1rem)] border-t border-ink pt-3 pb-8">
      <header className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        {/* The page's lead runs wide, so its title and line under it each take one line and the figure starts high; on a
            phone the line folds behind a disclosure, so the figure still starts high and the words (a kind's terms) can be
            opened. Only one of the two is displayed at a width, so a screen reader meets the words once. */}
        <div className={`[overflow-wrap:anywhere] ${lead ? "max-w-[150ch] min-w-[min(100%,34rem)] flex-1" : "max-w-[78ch]"}`}>
          <h2 className={`${lead ? "text-title leading-tight max-[47.5rem]:text-head max-[47.5rem]:leading-snug" : "text-head leading-snug"} font-semibold text-balance text-ink`}>
            {title}
          </h2>
          {/* About 75 characters a line: Archivo's "0", which ch measures, is wider than its average letter. */}
          {description && <p className={`mt-1 text-ink-2 ${lead ? "max-w-[140ch] max-[40rem]:hidden" : "max-w-[62ch]"}`}>{description}</p>}
          {description && lead && (
            <details className="group mt-1 min-[40rem]:hidden">
              <summary className="cursor-pointer list-none font-semibold text-ink-2">
                {descriptionSummary}
                <ChevronRight aria-hidden size={13} strokeWidth={1.75} className="ml-0.5 inline-block align-[-2px] transition-transform group-open:rotate-90" />
              </summary>
              <p className="mt-1 max-w-[62ch] text-ink-2">{description}</p>
            </details>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
      <footer className="mt-2 text-note leading-normal text-ink-3 [overflow-wrap:anywhere]">
        {notes && notes.length > 0 && (
          <ol className="mb-1.5 max-w-[92ch] space-y-0.5 text-ink-2">
            {notes.map((note) => (
              <li key={note.mark} className="grid grid-cols-[0.875rem_1fr]">
                <span className="font-semibold text-claret">{note.mark}</span>
                <span>{note.text}</span>
              </li>
            ))}
          </ol>
        )}
        <p>{source}</p>
      </footer>
    </section>
  );
}
