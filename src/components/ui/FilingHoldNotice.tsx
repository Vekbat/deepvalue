import type { ReactNode } from "react";
import { Notice } from "@/components/ui/Notice";
import { containmentKey, containmentText, filingLabel, filingLink, heldValuation, type FilingHold } from "@/data/universe/filingHolds";

/**
 * An issuer withheld for an unresolved SEC filing, or because its own model or periodic report failed a weekly check
 * (plan P4): the valuation last published, dated, each filing awaiting review with its link, and each failed check in
 * words. Shown at the head of every view of the company page.
 */
export function FilingHoldNotice({ hold, id, action }: { hold: FilingHold; id: string; action?: ReactNode }) {
  const several = hold.events.length > 1;
  const checks = hold.checks ?? [];
  const model = checks.some((check) => check.kind !== "report");
  const reports = checks.filter((check) => check.kind === "report");
  return (
    <section className="mb-6" aria-labelledby={id} data-filing-hold={hold.ticker} data-contained={checks.length ? hold.ticker : undefined}>
      <Notice tone="warning">
        <div className="grid items-start gap-x-5 sm:grid-cols-[1fr_auto]">
          <div className="max-w-[85ch]">
            <h2 className="font-semibold" id={id}>Valuation held at last published values</h2>
            <p className="mt-1 font-semibold">{heldValuation(hold.held)}</p>
            {hold.events.length > 0 && (
              <>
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
              </>
            )}
            {checks.length > 0 && (
              <>
                <p className="mt-2">The weekly model review withheld it:</p>
                <ul className="mt-1 list-disc pl-5" data-contained-reasons>
                  {checks.map((check) => (
                    <li key={containmentKey(check)}>{containmentText(check)}</li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-2 text-ink-2">
              {hold.events.length > 0 && (
                <>
                  The weekly refresh&apos;s filing rules withhold the valuation for {several ? "these filings" : "this filing"}, so no new
                  valuation is published until a reviewer records a decision or a saved 10-Q or 10-K covers a period ending on or after{" "}
                  {several ? "each filing" : "the filing"}.{" "}
                </>
              )}
              {model && <>A company whose own model fails a weekly check is withheld on its own, and publishes again once a later weekly run&apos;s checks pass for it. </>}
              {reports.length > 0 && <>Its statements stay as last filed until a later 10-Q or 10-K is read into them. </>}
              No current value per share, range or comparison with the price is shown in the meantime. The filed statements are
              unchanged.
            </p>
          </div>
          {action}
        </div>
      </Notice>
    </section>
  );
}
