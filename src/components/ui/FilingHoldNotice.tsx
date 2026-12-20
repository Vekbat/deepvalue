import type { ReactNode } from "react";
import { Notice } from "@/components/ui/Notice";
import {
  carriedAsOf, carriedFrom, carryReasonKey, carryReasonText, containmentKey, day, containmentText, filingLabel, filingLink, heldValuation, holdExpiry, holdTitle, modelChecks,
  type FilingHold,
} from "@/data/universe/filingHolds";

/**
 * An issuer withheld for an unresolved SEC filing, or because its own model or periodic report failed a weekly check
 * (plan P4): the valuation last published, dated, each filing awaiting review with its link, and each failed check in
 * words. An issuer carried forward (scripts/refresh/carried.ts) shows its flag instead: why it is not updated, the date
 * its values are from, and the value that release published. Shown at the head of every view of the company page.
 */
export function FilingHoldNotice({ hold, id, action }: { hold: FilingHold; id: string; action?: ReactNode }) {
  const several = hold.events.length > 1;
  // The checks the model review lists: a containment a carry already names is not repeated.
  const checks = modelChecks(hold);
  const model = checks.some((check) => check.kind !== "report");
  const reports = checks.filter((check) => check.kind === "report");
  const from = carriedFrom(hold);
  const reasons = hold.carry?.reasons ?? [];
  return (
    <section className="mb-6" aria-labelledby={id} data-filing-hold={hold.ticker} data-contained={hold.checks?.length ? hold.ticker : undefined}
      data-carried={from ? hold.ticker : undefined} data-carried-as-of={from?.asOf}>
      <Notice tone="warning">
        <div className="grid items-start gap-x-5 sm:grid-cols-[1fr_auto]">
          <div className="max-w-[85ch]">
            <h2 className="font-semibold" id={id}>{from ? holdTitle(hold) : "Valuation held at last published values"}</h2>
            <p className="mt-1 font-semibold">{from ? carriedAsOf(from) + " " : ""}{heldValuation(hold.held)}</p>
            {reasons.length > 0 && (
              <ul className="mt-2 list-disc pl-5" data-carried-reasons>
                {reasons.map((reason) => (
                  <li key={carryReasonKey(reason)}>{carryReasonText(reason)}</li>
                ))}
              </ul>
            )}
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
            {from ? (
              <p className="mt-2 text-ink-2">
                One company&apos;s problem does not hold the weekly release: this page shows the statements, price and value
                its {day(from.asOf)} release published, unchanged. {holdExpiry(hold)} No
                value is computed from this week&apos;s inputs in the meantime.
              </p>
            ) : (
              <p className="mt-2 text-ink-2">
                {hold.events.length > 0 && (
                  <>The weekly refresh&apos;s filing rules withhold the valuation for {several ? "these filings" : "this filing"}. </>
                )}
                {model && <>A company whose own model fails a weekly check is withheld on its own. </>}
                {reports.length > 0 && <>A company whose periodic report could not be read into its statements is withheld on its own. </>}
                {reasons.length > 0 && <>A company with no earlier values to carry forward is withheld on its own. </>}
                {/* What ends the hold, each rule with its own cutoff: the filing's period, the next run's checks, the report's
                    period (Gemini G6: a report-only hold named neither its period nor when the value publishes again). */}
                {holdExpiry(hold)} No current value per share, range or comparison with the price is shown in the meantime. The
                filed statements are unchanged.
              </p>
            )}
          </div>
          {action}
        </div>
      </Notice>
    </section>
  );
}
