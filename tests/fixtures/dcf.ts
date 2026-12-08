import type { DCFAssumptions, HistoricalFinancials } from "@/engines/dcf/engine";
import { generateDefaultAssumptions } from "@/engines/dcf/defaults";

/**
 * Illustrative inputs for the DCF engine, in millions.
 *
 * These are rounded, made-up figures at the scale of a large-cap hardware
 * company and of a small loss-making software company. They are not reported
 * data for any real company. Real companies enter the tests with the SEC data
 * layer.
 */

const largeCapRevenue = [365_800, 394_300, 383_300, 391_000, 408_000];
const largeCapCogs = [213_000, 223_500, 214_100, 210_400, 218_000];
const largeCapSga = [22_000, 25_100, 24_900, 26_100, 27_200];
const largeCapRnd = [21_900, 26_300, 29_900, 31_400, 33_500];
const largeCapDa = [11_300, 11_100, 11_500, 11_400, 11_700];
const largeCapNetIncome = [94_700, 99_800, 97_000, 93_700, 104_000];
const largeCapTax = [14_500, 19_300, 16_700, 29_700, 20_500];

const largeCapGrossProfit = largeCapRevenue.map((revenue, i) => revenue - largeCapCogs[i]);
const largeCapEbit = largeCapGrossProfit.map(
  (grossProfit, i) => grossProfit - largeCapSga[i] - largeCapRnd[i],
);

export const largeCapHistoricals: HistoricalFinancials = {
  years: [2021, 2022, 2023, 2024, 2025],
  revenue: largeCapRevenue,
  cogs: largeCapCogs,
  grossProfit: largeCapGrossProfit,
  sga: largeCapSga,
  rnd: largeCapRnd,
  da: largeCapDa,
  sbc: [7_900, 9_000, 10_800, 11_700, 12_600],
  ebit: largeCapEbit,
  ebitda: largeCapEbit.map((ebit, i) => ebit + largeCapDa[i]),
  capex: [11_100, 10_700, 11_000, 9_400, 10_500],
  workingCapital: [-22_000, -29_500, -26_800, -35_200, -38_100],
  netIncome: largeCapNetIncome,
  taxExpense: largeCapTax,
  ebt: largeCapNetIncome.map((netIncome, i) => netIncome + largeCapTax[i]),
  netDebt: 42_000,
  minorityInterest: 0,
  preferredEquity: 0,
  dilutedShares: 15_100,
  currentPrice: 232,
  currentEV: 15_100 * 232 + 42_000,
  ltmRevenue: 412_500,
};

/** Two years of history, negative EBIT, no enterprise value, no LTM revenue. */
export const smallLossMakerHistoricals: HistoricalFinancials = {
  years: [2024, 2025],
  revenue: [120, 180],
  cogs: [42, 58],
  grossProfit: [78, 122],
  sga: [70, 88],
  rnd: [48, 60],
  da: [6, 9],
  sbc: [22, 30],
  ebit: [-40, -26],
  ebitda: [-34, -17],
  capex: [8, 11],
  workingCapital: [-5, -9],
  netIncome: [-43, -29],
  taxExpense: [0, 0],
  ebt: [-43, -29],
  netDebt: -150,
  minorityInterest: 4,
  preferredEquity: 12,
  dilutedShares: 85,
  currentPrice: 14,
};

const largeCapDefaults = generateDefaultAssumptions(largeCapHistoricals, { projectionYears: 5 });
const base = largeCapDefaults.base;

export interface DcfCase {
  name: string;
  historicals: HistoricalFinancials;
  assumptions: DCFAssumptions;
}

/** Every case below has its full engine output held in tests/golden/dcf/. */
export const dcfCases: DcfCase[] = [
  { name: "large-cap-bear", historicals: largeCapHistoricals, assumptions: largeCapDefaults.bear },
  { name: "large-cap-base", historicals: largeCapHistoricals, assumptions: largeCapDefaults.base },
  { name: "large-cap-bull", historicals: largeCapHistoricals, assumptions: largeCapDefaults.bull },
  {
    name: "large-cap-ten-years",
    historicals: largeCapHistoricals,
    assumptions: generateDefaultAssumptions(largeCapHistoricals, {
      projectionYears: 10,
      riskFreeRate: 0.043,
      beta: 1.2,
      currentEVtoEBITDA: 18,
    }).base,
  },
  {
    name: "large-cap-perpetuity-end-year-sbc-added-back",
    historicals: largeCapHistoricals,
    assumptions: {
      ...base,
      terminalValueMethod: "perpetuity",
      useMidYearConvention: false,
      addBackSBC: true,
    },
  },
  {
    name: "large-cap-exit-multiple",
    historicals: largeCapHistoricals,
    assumptions: { ...base, terminalValueMethod: "exitMultiple", exitMultiple: 16 },
  },
  {
    name: "large-cap-wacc-override",
    historicals: largeCapHistoricals,
    assumptions: { ...base, waccOverride: 0.09 },
  },
  {
    name: "large-cap-unnormalised-weights",
    historicals: largeCapHistoricals,
    assumptions: {
      ...base,
      equityWeight: 0.7,
      debtWeight: 0.4,
      sizePremium: 0.01,
      companySpecificPremium: 0.005,
      otherAdjustments: 2_500,
      blendWeight: 0.25,
    },
  },
  {
    name: "large-cap-growth-above-wacc",
    historicals: largeCapHistoricals,
    assumptions: { ...base, terminalValueMethod: "perpetuity", terminalGrowthRate: 0.12 },
  },
  {
    name: "large-cap-no-ltm-revenue",
    historicals: { ...largeCapHistoricals, ltmRevenue: undefined },
    assumptions: base,
  },
  {
    name: "small-loss-maker-base",
    historicals: smallLossMakerHistoricals,
    assumptions: generateDefaultAssumptions(smallLossMakerHistoricals).base,
  },
  {
    name: "small-loss-maker-bull-seven-years",
    historicals: smallLossMakerHistoricals,
    assumptions: generateDefaultAssumptions(smallLossMakerHistoricals, { projectionYears: 7 }).bull,
  },
];
