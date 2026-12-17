import { TextButton } from "@/components/ui/Notice";

/**
 * The views that value a company, which an issuer held for an unresolved SEC filing does not show. Its page keeps the
 * filed statements and the cited filing notice; every per-share value, range, implied price, comparison with the
 * price and football field waits for a reviewer's decision (src/data/universe/filingHolds.ts).
 */
export const HELD_VIEWS: ReadonlySet<string> = new Set(["overview", "comps", "precedents", "dcf", "lbo"]);

/**
 * In place of a valuation view while the issuer is held. The filing notice above it gives the value last published,
 * dated, and each filing with its link; this says why the view is empty and where the filed figures are.
 */
export function HeldView({ name, label, view, onOpen }: { name: string; label: string; view: string; onOpen: (view: "financials") => void }) {
  return (
    <section className="mb-6 max-w-[85ch]" aria-labelledby="held-view-heading" data-held-view={view}>
      <h2 id="held-view-heading" className="text-lead font-semibold">
        {view === "overview" ? "No current valuation" : label}: withheld pending SEC review
      </h2>
      <p className="mt-2 text-ink-2">
        No current value per share, range or comparison with the price is shown for {name} while a recent SEC filing
        awaits review. The value last published stands, as the notice above gives it, until a reviewer records a decision
        or a saved 10-Q or 10-K covers a period ending on or after the filing. The filed statements are unchanged.
      </p>
      <div className="mt-3">
        <TextButton onClick={() => onOpen("financials")}>Open the filed statements</TextButton>
      </div>
    </section>
  );
}
