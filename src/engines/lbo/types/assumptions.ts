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
