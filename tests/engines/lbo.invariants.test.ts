import { describe, expect, it } from "vitest";
import { calculateLBO, type LBOOutput } from "@/engines/lbo";
import { npv } from "@/engines/shared/financialMath";
import { lboCases, type LboCase } from "../fixtures/lbo";

/**
 * Properties that must hold for any LBO, whatever the inputs. They are checked
 * on every fixture case, so they cover revolver draws, PIK interest, dividend
 * recaps, call protection, prepayment penalties and liquidity shortfalls.
 */

const run = (c: LboCase): LBOOutput =>
  calculateLBO(c.historicals, c.transaction, c.operating, c.exit);

const results = lboCases.map((c) => ({ c, out: run(c) }));

/** Tolerance scaled to the size of the deal: a millionth of total uses, at least 1e-6. */
const tolerance = (out: LBOOutput): number => Math.max(Math.abs(out.sourcesAndUses.totalUses) * 1e-9, 1e-6);

const revolverDraw = (out: LBOOutput, yearIndex: number): number =>
  out.debtSchedule
    .filter((tranche) => tranche.trancheType === "revolver")
    .reduce((acc, tranche) => acc + tranche.years[yearIndex]!.revolverDraw, 0);

/**
 * Cash the model could not find: the part of a year's liquidity shortfall that
 * is an operating deficit floored at zero, as opposed to a dividend recap that
 * went unpaid (which never touches cash).
 */
const unfundedDeficit = (c: LboCase, out: LBOOutput, yearIndex: number): number => {
  const year = out.cashFlowWaterfall.years[yearIndex]!;
  const exitYear = Math.min(Math.max(c.exit.exitYear, 1), c.operating.projectionYears);
  const requestedRecap =
    yearIndex < exitYear ? Math.max(c.exit.dividendRecaps[yearIndex] ?? 0, 0) : 0;
  return year.liquidityShortfall - (requestedRecap - year.dividendRecap);
};

/** Ending cash less what the year's flows say it should be. Zero when cash reconciles. */
const cashResidual = (c: LboCase, out: LBOOutput, yearIndex: number): number => {
  const year = out.cashFlowWaterfall.years[yearIndex]!;
  const beginningCash = year.endingCashBalance - year.cashBuild;
  const expected =
    beginningCash +
    year.preSweepCashFlow +
    revolverDraw(out, yearIndex) -
    year.totalCashSweep -
    year.dividendRecap +
    unfundedDeficit(c, out, yearIndex);
  return year.endingCashBalance - expected;
};

const drawsRevolver = (out: LBOOutput): boolean =>
  out.cashFlowWaterfall.years.some((_, i) => revolverDraw(out, i) > 0);

const reservesMinimumCash = (c: LboCase): boolean => (c.transaction.entry.minimumCashBalance ?? 0) > 0;

describe("LBO invariants", () => {
  describe.each(results)("$c.name", ({ out }) => {
    it("sources equal uses, and the sources add up", () => {
      const s = out.sourcesAndUses;
      expect(Math.abs(s.totalSources - s.totalUses)).toBeLessThanOrEqual(tolerance(out));
      expect(Math.abs(s.excessOrShortfall)).toBeLessThanOrEqual(tolerance(out));
      const sumOfSources = s.totalDebt + s.managementRollover + s.otherSources + s.sponsorEquity;
      expect(Math.abs(sumOfSources - s.totalUses)).toBeLessThanOrEqual(tolerance(out));
    });

    it("debt balances never go negative and roll forward year to year", () => {
      for (const tranche of out.debtSchedule) {
        tranche.years.forEach((year, i) => {
          expect(year.endingBalance).toBeGreaterThanOrEqual(-tolerance(out));
          const rolled =
            year.beginningBalance +
            year.pikInterest -
            year.mandatoryAmortization -
            year.cashSweepRepayment +
            year.revolverDraw;
          expect(Math.abs(year.endingBalance - rolled)).toBeLessThanOrEqual(tolerance(out));
          if (i > 0) {
            expect(year.beginningBalance).toBe(tranche.years[i - 1]!.endingBalance);
          }
        });
      }
    });

    it("total debt equals the sum of the tranches, and net debt ties to cash", () => {
      out.creditMetrics.years.forEach((year, i) => {
        const trancheTotal = out.debtSchedule.reduce(
          (acc, tranche) => acc + tranche.years[i]!.endingBalance,
          0,
        );
        expect(Math.abs(year.totalDebt - trancheTotal)).toBeLessThanOrEqual(tolerance(out));
        const cash = out.cashFlowWaterfall.years[i]!.endingCashBalance;
        expect(Math.abs(year.netDebt - (year.totalDebt - cash))).toBeLessThanOrEqual(tolerance(out));
      });
    });

    it("cash is never negative and each year's cash build is the change in the balance", () => {
      const years = out.cashFlowWaterfall.years;
      years.forEach((year, i) => {
        expect(year.endingCashBalance).toBeGreaterThanOrEqual(0);
        if (i > 0) {
          const change = year.endingCashBalance - years[i - 1]!.endingCashBalance;
          expect(Math.abs(change - year.cashBuild)).toBeLessThanOrEqual(tolerance(out));
        }
      });
    });

    it("IRR sets the net present value of the sponsor cash flows to zero", () => {
      const { grossIrr, cashFlows } = out.returns;
      if (grossIrr === null) {
        // No IRR exists when the flows never turn positive, or the loss is total.
        const hasInflow = cashFlows.slice(1).some((cf) => cf > 0);
        const hasOutflow = cashFlows.some((cf) => cf < 0);
        expect(hasInflow && hasOutflow && out.returns.grossMoic! > 0.001).toBe(false);
        return;
      }
      // The solver stops within 0.0001 of the root, so the NPV must change sign
      // across that window even when it is not exactly zero at the reported rate.
      const below = npv(grossIrr - 0.0001, cashFlows);
      const above = npv(grossIrr + 0.0001, cashFlows);
      expect(Math.sign(below)).not.toBe(Math.sign(above));
    });

    it("MOIC is total sponsor proceeds over sponsor equity invested", () => {
      const { grossMoic, cashFlows, sponsorEquityInvested } = out.returns;
      expect(cashFlows[0]).toBe(-sponsorEquityInvested);
      if (grossMoic === null) {
        expect(sponsorEquityInvested).toBeLessThanOrEqual(0);
        return;
      }
      const proceeds = cashFlows.slice(1).reduce((acc, cf) => acc + cf, 0);
      expect(grossMoic).toBeCloseTo(proceeds / sponsorEquityInvested, 10);
    });

    it("the interest and tax circularity converges", () => {
      const { converged, tolerance: limit, iterations } = out.diagnostics.circularity;
      expect(converged).toBe(true);
      expect(iterations[iterations.length - 1]!.maxInterestDelta).toBeLessThanOrEqual(limit);
    });

    it("the exit bridge reconciles", () => {
      const e = out.exitAnalysis;
      expect(e.exitEnterpriseValue).toBeCloseTo(e.exitEbitda * e.exitMultiple, 6);
      expect(Math.abs(e.netDebtAtExit - (e.debtAtExit - e.cashAtExit))).toBeLessThanOrEqual(tolerance(out));
      const bridged = e.exitEnterpriseValue - e.netDebtAtExit - e.exitCosts - e.managementDilution;
      expect(Math.abs(e.exitEquityValue - bridged)).toBeLessThanOrEqual(tolerance(out));
    });
  });
});

describe("LBO ending cash reconciles to the year's flows", () => {
  // Ending cash = beginning cash + cash flow before sweeps + revolver draws
  //               − debt repaid − dividends paid (+ any deficit left unfunded).

  const clean = results.filter(({ c, out }) => !drawsRevolver(out) && !reservesMinimumCash(c));
  const withDraws = results.filter(({ c, out }) => drawsRevolver(out) && !reservesMinimumCash(c));
  const withMinimumCash = results.filter(({ c }) => reservesMinimumCash(c));

  it("covers each kind of case", () => {
    expect(clean.length).toBeGreaterThan(0);
    expect(withDraws.length).toBeGreaterThan(0);
    expect(withMinimumCash.length).toBeGreaterThan(0);
  });

  it.each(clean)("$c.name", ({ c, out }) => {
    out.cashFlowWaterfall.years.forEach((_, i) => {
      expect(Math.abs(cashResidual(c, out, i))).toBeLessThanOrEqual(tolerance(out));
    });
  });

  // KNOWN DEFECT, carried over unchanged from the original LBO engine.
  // When the revolver is drawn, half a year of interest on the draw is added to
  // interest expense but never taken out of cash, so ending cash is overstated
  // by draw × rate × 0.5. These tests assert the correct behaviour and are
  // marked as expected failures; they will start failing when the engine is
  // fixed, which is the signal to turn them into ordinary tests.
  it.fails.each(withDraws)("known defect, revolver draw interest: $c.name", ({ c, out }) => {
    out.cashFlowWaterfall.years.forEach((_, i) => {
      expect(Math.abs(cashResidual(c, out, i))).toBeLessThanOrEqual(tolerance(out));
    });
  });

  it.each(withDraws)("the revolver defect is exactly the unpaid draw interest: $c.name", ({ c, out }) => {
    const revolver = out.debtSchedule.find((tranche) => tranche.trancheType === "revolver")!;
    out.cashFlowWaterfall.years.forEach((_, i) => {
      const unpaidInterest = revolverDraw(out, i) * revolver.years[i]!.cashRate * 0.5;
      expect(Math.abs(cashResidual(c, out, i) - unpaidInterest)).toBeLessThanOrEqual(tolerance(out));
    });
  });

  // KNOWN DEFECT, carried over unchanged from the original LBO engine.
  // A minimum cash balance is held back from the debt sweep and then dropped:
  // the reserve is not carried into the next year's cash, so up to the minimum
  // balance disappears from the model every year.
  it.fails.each(withMinimumCash)("known defect, minimum cash reserve: $c.name", ({ c, out }) => {
    out.cashFlowWaterfall.years.forEach((_, i) => {
      expect(Math.abs(cashResidual(c, out, i))).toBeLessThanOrEqual(tolerance(out));
    });
  });

  it.each(withMinimumCash)("the reserve defect never loses more than the minimum balance: $c.name", ({ c, out }) => {
    const minimumCash = c.transaction.entry.minimumCashBalance ?? 0;
    const revolver = out.debtSchedule.find((tranche) => tranche.trancheType === "revolver");
    out.cashFlowWaterfall.years.forEach((_, i) => {
      const unpaidInterest = revolver
        ? revolverDraw(out, i) * revolver.years[i]!.cashRate * 0.5
        : 0;
      const lost = unpaidInterest - cashResidual(c, out, i);
      expect(lost).toBeGreaterThanOrEqual(-tolerance(out));
      expect(lost).toBeLessThanOrEqual(minimumCash + tolerance(out));
    });
  });
});
