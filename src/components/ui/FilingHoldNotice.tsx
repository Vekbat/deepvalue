import type { ReactNode } from "react";
import { Notice } from "@/components/ui/Notice";
import { filingLabel, filingLink, heldValuation, type FilingHold } from "@/data/universe/filingHolds";

/**
 * An issuer withheld for an unresolved SEC filing: the valuation last published, dated, and each filing awaiting
 * review with its link. Shown at the head of the company page, on every view of a specialist company.
 */
export function FilingHoldNotice({ hold, id, action }: { hold: FilingHold; id: string; action?: ReactNode }) {
  const several = hold.events.length > 1;
  return (
    <section className="mb-6" aria-labelledby={id} data-filing-hold={hold.ticker}>
      <Notice tone="warning">
        <div className="grid items-start gap-x-5 sm:grid-cols-[1fr_auto]">
          <div className="max-w-[85ch]">
            <h2 className="font-semibold" id={id}>Valuation held at last published values</h2>
            <p className="mt-1 font-semibold">{heldValuation(hold.held)}</p>
            <p className="mt-2">{several ? "Filings" : "Filing"} awaiting SEC review:</p>
            <ul className="mt-1 list-disc pl-5">
              {hold.events.map(({ event }) => (
                <li key={event.accession}>
                  <a href={filingLink(event)} className="text-claret underline underline-offset-2" rel="noopener noreferrer">
                    {filingLabel(event)}
                  </a>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-ink-2">
              The weekly refresh could not route {several ? "these filings" : "this filing"} automatically, so no new
              valuation is published until a reviewer records a decision. Figures elsewhere on this page use current
              prices and inputs. They are diagnostics, not a valuation.
            </p>
          </div>
          {action}
        </div>
      </Notice>
    </section>
  );
}
