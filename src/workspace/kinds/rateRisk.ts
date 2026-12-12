import { valueExcessReturn, type ExcessReturnInputs } from "@/engines/equity";
import { COST_OF_EQUITY_CAP } from "./shared";
import type { KindContext } from "./types";

/** All three stresses change the discount rate alone, leaving the return path
 * fixed. Re-running the terminal spread rule would mix two different effects. */
export function rateRisk(inputs: ExcessReturnInputs | null, reference: KindContext["reference"], floor: number) {
  const { riskFreeRate, equityRiskPremium, peerBeta } = reference;
  const beta = peerBeta ?? 1;
  const raw = riskFreeRate + beta * equityRiskPremium;
  const policy = Math.min(COST_OF_EQUITY_CAP, Math.max(floor, raw));
  const bound = raw < floor ? "floor" : raw > COST_OF_EQUITY_CAP ? "cap" : null;
  const at = (rate: number) => {
    const result = inputs && valueExcessReturn({ ...inputs, costOfEquity: rate });
    return { rate, perShare: result?.ok ? result.perShare : null };
  };
  const inUse = inputs?.costOfEquity ?? policy;
  return {
    beta, riskFreeRate, equityRiskPremium, fallback: peerBeta === null, floor, bound, policy,
    raw: at(raw), lower: at(inUse - 0.01), higher: at(inUse + 0.01),
    overridden: Math.abs(inUse - policy) > 1e-10,
  };
}

export type RateRisk = ReturnType<typeof rateRisk>;
