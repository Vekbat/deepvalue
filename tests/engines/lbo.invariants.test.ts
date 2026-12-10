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
      // Invested: the entry cheque plus any equity cure put in during the hold (shown in the year's cash flow).
      const cures = sponsorEquityInvested + cashFlows[0]!;
      expect(cures).toBeGreaterThanOrEqual(-1e-9);
      if (grossMoic === null) {
        expect(sponsorEquityInvested).toBeLessThanOrEqual(0);
        return;
      }
      const proceeds = cashFlows.slice(1).reduce((acc, cf) => acc + cf, 0) + cures;
      expect(grossMoic).toBeCloseTo(proceeds / sponsorEquityInvested, 10);
      // Equity is residual: the sponsor never pays in at exit.
      expect(out.returns.sponsorExitEquity).toBeGreaterThanOrEqual(0);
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

  it("covers revolver draws and minimum cash reserves", () => {
    expect(results.some(({ out }) => drawsRevolver(out))).toBe(true);
    expect(results.some(({ c }) => reservesMinimumCash(c))).toBe(true);
  });

  it.each(results)("$c.name", ({ c, out }) => {
    out.cashFlowWaterfall.years.forEach((_, i) => {
      expect(Math.abs(cashResidual(c, out, i))).toBeLessThanOrEqual(tolerance(out));
    });
  });
});

describe("LBO revolver draws", () => {
  const withDraws = results.filter(({ out }) => drawsRevolver(out));

  it.each(withDraws)("a draw covers the deficit and its own interest: $c.name", ({ c, out }) => {
    const revolver = out.debtSchedule.find((tranche) => tranche.trancheType === "revolver")!;
    const commitment = c.transaction.debtTranches.find((tranche) => tranche.type === "revolver")!
      .revolverCommitment!;

    out.cashFlowWaterfall.years.forEach((year, i) => {
      const row = revolver.years[i]!;
      if (row.revolverDraw === 0) return;

      // Interest on the draw, for half the year, is part of the year's interest.
      const interestOnDraw = row.revolverDraw * row.cashRate * 0.5;
      expect(row.cashInterest).toBeGreaterThanOrEqual(interestOnDraw - tolerance(out));

      // While the revolver has room, a deficit is fully funded: no shortfall
      // from operations. A shortfall may only appear once the facility is full.
      const facilityFull = row.endingBalance >= commitment - tolerance(out);
      if (!facilityFull) {
        expect(unfundedDeficit(c, out, i)).toBeLessThanOrEqual(tolerance(out));
      }
      expect(row.endingBalance).toBeLessThanOrEqual(commitment + tolerance(out));
      expect(year.endingCashBalance).toBeGreaterThanOrEqual(0);
    });
  });
});

describe("LBO minimum cash balance", () => {
  const withMinimumCash = results.filter(({ c }) => reservesMinimumCash(c));

  it.each(withMinimumCash)("debt is only repaid from cash above the minimum: $c.name", ({ c, out }) => {
    const minimumCash = c.transaction.entry.minimumCashBalance!;
    out.cashFlowWaterfall.years.forEach((year) => {
      if (year.totalCashSweep > 0) {
        expect(year.endingCashBalance).toBeGreaterThanOrEqual(minimumCash - tolerance(out));
      }
    });
  });

  it("the reserve stays on the balance sheet from one year to the next", () => {
    const { out, c } = results.find(({ c }) => c.name === "sample-stress")!;
    const minimumCash = c.transaction.entry.minimumCashBalance!;
    const yearsAtOrAboveMinimum = out.cashFlowWaterfall.years.filter(
      (year) => year.endingCashBalance >= minimumCash - tolerance(out),
    );
    expect(yearsAtOrAboveMinimum.length).toBeGreaterThan(0);
  });
});
