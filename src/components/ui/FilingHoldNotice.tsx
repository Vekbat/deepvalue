import type { ReactNode } from "react";
import { Notice } from "@/components/ui/Notice";
import { filingLabel, filingLink, heldValuation, type FilingHold } from "@/data/universe/filingHolds";

/**
 * An issuer withheld for an unresolved SEC filing: the valuation last published, dated, and each filing awaiting
 * review with its link. Shown at the head of every view of the company page.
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
              The weekly refresh&apos;s filing rules withhold the valuation for {several ? "these filings" : "this filing"}, so no new valuation
              is published until a reviewer records a decision or a saved 10-Q or 10-K covers a period ending on or after{" "}
              {several ? "each filing" : "the filing"}. No current value per share, range or comparison with the price is
              shown in the meantime. The filed statements are unchanged.
            </p>
          </div>
          {action}
        </div>
      </Notice>
    </section>
  );
}
