import type { ReactNode } from "react";

interface ExhibitProps {
  /** The takeaway, as a sentence. It is computed from the exhibit's own data. */
  title: string;
  /** What the exhibit shows, when the title alone does not say. */
  description?: ReactNode;
  /** Controls that act on this exhibit, set to the right of the title. */
  actions?: ReactNode;
  /** Where the figures come from. Every exhibit states its sources at its foot. */
  source: ReactNode;
  children: ReactNode;
}

/**
 * One page of the book: a takeaway for a title, the evidence beneath it, and
 * its sources at the foot.
 */
export function Exhibit({ title, description, actions, source, children }: ExhibitProps) {
  return (
    <section className="border-t border-ink pt-3 pb-8">
      <header className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="max-w-[78ch]">
          <h2 className="text-head leading-snug font-semibold text-balance text-ink">{title}</h2>
          {description && <p className="mt-1 text-ink-2">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
      <footer className="mt-2 text-note leading-normal text-ink-3">{source}</footer>
    </section>
  );
}
