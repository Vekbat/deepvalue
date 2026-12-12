import { percent, perShare } from "@/workspace/format";
import type { RateRisk } from "@/workspace/kinds/rateRisk";

/** The rate panel uses the equity model even if a peer multiple leads. */
export function RateRiskNote({ risk }: { risk: RateRisk }) {
  const { raw, lower, higher, fallback, policy, bound, overridden } = risk;
  return (
    <div className="mb-3 max-w-[75ch] text-note text-ink-2">
      <p>
        {fallback ? "Assumed market beta of 1.00. Fewer than three peers have eligible returns." : `Peer beta ${risk.beta.toFixed(3)}.`}{" "}
        Unbounded CAPM gives {percent(raw.rate, 2)}.{" "}
        {bound ? `The ${percent(policy, 2)} policy ${bound} sets the default.` : "The default uses CAPM."}{" "}
        {overridden && "You changed the discount rate."}
      </p>
      <p>
        With the return path held fixed, the excess-return model gives {perShare(raw.perShare)} under unbounded CAPM.
        Moving the selected rate down or up 100 bp gives {perShare(lower.perShare)} at {percent(lower.rate, 2)} and {perShare(higher.perShare)} at {percent(higher.rate, 2)}.
        {[raw, lower, higher].some((s) => s.perShare === null) && " A dash marks an unavailable value. The rate must exceed terminal growth."}
      </p>
    </div>
  );
}
