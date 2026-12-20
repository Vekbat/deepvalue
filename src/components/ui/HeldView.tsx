import { TextButton } from "@/components/ui/Notice";
import { carriedFrom, day, heldFor, holdEnds, type FilingHold } from "@/data/universe/filingHolds";

/**
 * The views that value a company, which a held issuer does not show: one held for an unresolved SEC filing, or whose own
 * model or periodic report failed a weekly check (plan P4). Its page keeps the filed statements and the cited notice;
 * every per-share value, range, implied price, comparison with the price and football field waits for the hold to end
 * (src/data/universe/filingHolds.ts). A carried issuer's (scripts/refresh/carried.ts) are not rebuilt either: the release
 * its values come from published its headline, which the notice gives, and rebuilding a view would mix its statements
 * and price with this week's rates, betas and peers.
 */
export const HELD_VIEWS: ReadonlySet<string> = new Set(["overview", "comps", "precedents", "dcf", "lbo"]);

/**
 * In place of a valuation view while the issuer is held. The notice above it gives the value last published, dated,
 * each filing with its link and each failed check; this says why the view is empty and where the filed figures are.
 */
export function HeldView({ name, label, view, hold, onOpen }: { name: string; label: string; view: string; hold: FilingHold; onOpen: (view: "financials") => void }) {
  const filings = hold.events.length > 0;
  const checks = Boolean(hold.checks?.length);
  const why = [filings && "a recent SEC filing awaits review", checks && "its own model or report failed a weekly check"].filter(Boolean).join(" and ");
  const ends = holdEnds(hold);
  const from = carriedFrom(hold);
  if (from) {
    const on = day(from.asOf);
    return (
      <section className="mb-6 max-w-[85ch]" aria-labelledby="held-view-heading" data-held-view={view} data-carried-view={view}>
        <h2 id="held-view-heading" className="text-lead font-semibold">
          {view === "overview" ? "Valuation" : label}: as published {on}, not rebuilt
        </h2>
        <p className="mt-2 text-ink-2">
          {name} is not updated this week, pending {heldFor(hold)}. The value its {on} release published stands, as the notice
          above gives it, until {ends}. This view is not rebuilt in the meantime: it would combine the {on} statements and price
          with this week&apos;s rates, betas and peers, a value that was never published. The statements shown are the {on} release&apos;s.
        </p>
        <div className="mt-3">
          <TextButton onClick={() => onOpen("financials")}>Open the filed statements</TextButton>
        </div>
      </section>
    );
  }
  return (
    <section className="mb-6 max-w-[85ch]" aria-labelledby="held-view-heading" data-held-view={view}>
      <h2 id="held-view-heading" className="text-lead font-semibold">
        {view === "overview" ? "No current valuation" : label}: withheld pending {heldFor(hold)}
      </h2>
      <p className="mt-2 text-ink-2">
        No current value per share, range or comparison with the price is shown for {name} while {why || "it is not updated"}.
        The value last published stands, as the notice above gives it, until {ends}. The filed statements are unchanged.
      </p>
      <div className="mt-3">
        <TextButton onClick={() => onOpen("financials")}>Open the filed statements</TextButton>
      </div>
    </section>
  );
}
