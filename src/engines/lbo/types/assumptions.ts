export type ProjectionYears = 5 | 7 | 10;

export interface OperatingAssumptions {
  projectionYears: ProjectionYears;
  revenueGrowth: number[];
  ebitdaMargin: number[];
  daPercent: number[];
  sbcPercent: number[];
  detailedCostBuild?: {
    enabled: boolean;
    grossMargin: number[];
    sgnaPercent: number[];
    rdPercent: number[];
    otherOpExPercent: number[];
  };
  taxRate: number;
  capexPercent: number[];
  nwcPercent: number[];
  sofrForecast: number[];
  sofrFlat: boolean;
  managementFee: number;
  /**
   * The most interest that may be deducted for tax in a year, as a share of EBITDA: 30% under the
   * US rule (section 163(j)) and the UK and EU interest limits. Interest above it is paid but not
   * deducted (and not carried forward here). Unset: all interest is deducted.
   */
  interestDeductionCap?: number | null;
  /**
   * Cash paid each year to holders of claims that stay in place through the buyout, chiefly the
   * noncontrolling interests' share of profit. Held flat; taken out of levered free cash flow.
   */
  claimsPayout?: number;
  synergies: {
    total: number;
    phaseInPct: number[];
  };
  oneTimeCosts: number;
}

export interface ExitAssumptions {
  exitYear: number;
  exitMultiple: number;
  exitCostsPct: number;
  mgmtDilutionPct: number;
  dividendRecaps: number[];
  /** Claims ahead of the equity other than net debt that stay in place through the buyout, held flat to exit. */
  otherClaims?: number;
}

export interface ScenarioAssumptions {
  base: {
    operating: OperatingAssumptions;
    exit: ExitAssumptions;
  };
  upside: {
    operating: OperatingAssumptions;
    exit: ExitAssumptions;
  };
  downside: {
    operating: OperatingAssumptions;
    exit: ExitAssumptions;
  };
}
