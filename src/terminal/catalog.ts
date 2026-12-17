import { METRICS as core, METRIC_INFO as labels, type ScreenRow as Base } from "@/components/landing/screen";
import { formatFigure, multiple, percent } from "@/workspace/format";
import type { CoveringReport } from "@/data/universe/filingHolds";
const usd = (value: number | null) =>
  value == null ? "—" : (value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 });
const other = {
  priceToFfo: { label: "Price / funds from operations, REIT model", short: "P / FFO", format: multiple },
  revenue: { label: "LTM sales, $m", short: "Sales $m", format: usd },
  enterprise: { label: "Enterprise value, $m", short: "EV $m", format: usd },
  ebitda: { label: "Adjusted LTM EBITDA, $m", short: "EBITDA $m", format: usd },
  leverage: { label: "LTM net debt / adjusted EBITDA", short: "Net leverage", format: multiple },
  evSales: { label: "EV / LTM sales", short: "EV / sales", format: multiple },
  gross: { label: "LTM gross margin", short: "Gross margin", format: percent },
  ebitdaGrowth: { label: "Unadjusted FY EBITDA growth", short: "EBITDA YoY", format: percent },
  coverage: { label: "LTM EBIT / interest expense", short: "Coverage", format: multiple },
  fcfYield: { label: "LTM free cash flow yield", short: "FCF yield", format: percent },
  roic: { label: "LTM return on invested capital", short: "ROIC", format: percent },
  workingCapital: { label: "Current assets less current liabilities, $m", short: "WC $m", format: usd },
  dispersion: { label: "Absolute DCF to peers spread / price", short: "Dispersion", format: percent },
};
export const METRICS = [...core, ...(Object.keys(other) as (keyof typeof other)[])] as const;
export type Metric = (typeof METRICS)[number];
// The saved Terminal snapshot is in USD, independently of the last open report's currency.
const usdPerShare = (value: number | null) => formatFigure(value, "usdPerShare");
export const METRIC_INFO = {
  ...labels,
  ...other,
  price: { ...labels.price, format: usdPerShare },
  value: { ...labels.value, format: usdPerShare },
};
export type ScreenRow = Base &
  Record<keyof typeof other, number | null> & {
    ffoFiling?: {
      url: string;
      form: string;
      accession: string;
      perShare: number;
      basis: "reported" | "computed";
    };
    country: string | null;
    cik: string;
    fiscalEnd: string | null;
    latestFiled: string | null;
    retrievedAt: string | null;
    periodEnd: string | null;
    accession: string | null;
    covers: CoveringReport | null;
  };
const definitions: Record<Metric, [string, string, string, string]> = {
  price: ["PRICE", "CLOSE", "USD/share", "Saved closing quote"],
  marketCap: ["MARKET_CAP", "CLOSE", "USD", "Price × diluted shares (specialists use latest shares)"],
  value: ["VALUE", "BASE", "USD/share", "Saved headline method, base assumptions"],
  gap: ["VALUE_GAP", "BASE", "fraction", "Headline value ÷ close − 1"],
  evEbitda: ["EV_EBITDA", "LTM", "x", "Saved EV ÷ positive adjusted EBITDA"],
  priceEarnings: ["PE", "LTM", "x", "Operating companies and REITs use equity market value ÷ positive earnings (REITs use LTM income to common). Banks and insurers use price ÷ positive diluted EPS. Parts companies use positive EPS on the model’s share basis."],
  priceToFfo: ["P_FFO", "BASE", "x", "REIT price ÷ FFO per share and unit, reported fiscal year or derived from latest period"],
  growth: ["REVENUE_GROWTH", "FY", "fraction", "Latest fiscal sales ÷ prior fiscal sales − 1"],
  margin: ["EBITDA_MARGIN", "LTM", "fraction", "Adjusted EBITDA ÷ sales"],
  priceToBook: ["PB", "LTM", "x", "Price ÷ book value per common share"],
  returnOnEquity: ["ROE", "LTM", "fraction", "Net income ÷ common equity, subject to sector methodology"],
  dividendYield: ["DIVIDEND_YIELD", "LTM", "fraction", "Annual dividends ÷ market capitalization"],
  revenue: ["REVENUE", "LTM", "USD", "Sales, saved comparable basis"],
  enterprise: ["EV", "LTM", "USD", "Price × diluted shares + net debt and other claims"],
  ebitda: ["EBITDA", "LTM", "USD", "Saved adjusted comparable EBITDA"],
  leverage: ["NET_LEVERAGE", "LTM", "x", "Balance sheet net debt ÷ positive adjusted EBITDA"],
  evSales: ["EV_REVENUE", "LTM", "x", "Enterprise value ÷ sales"],
  gross: ["GROSS_MARGIN", "LTM", "fraction", "Gross profit ÷ revenue"],
  ebitdaGrowth: ["EBITDA_GROWTH", "FY", "fraction", "Unadjusted EBITDA ÷ prior positive EBITDA − 1"],
  coverage: ["INTEREST_COVERAGE", "LTM", "x", "Operating income ÷ positive interest expense"],
  fcfYield: ["FCF_YIELD", "LTM", "fraction", "Operating cash flow plus signed capex ÷ diluted market value"],
  roic: [
    "ROIC",
    "LTM",
    "fraction",
    "Operating income × (1 − effective tax rate) ÷ (ending equity + net debt). Positive pretax profit and tax rate within 0–100% required.",
  ],
  workingCapital: ["WORKING_CAPITAL", "LTM", "USD", "Total current assets less total current liabilities"],
  dispersion: [
    "DISPERSION",
    "BASE",
    "fraction",
    "Absolute difference between DCF and peer EV / EBITDA estimates ÷ close",
  ],
};
/** The denominator date is independent of the saved quote date. */
export function metricPeriodEnd(row: ScreenRow, field: Metric, closeDate: string | null) {
  if (field === "priceToFfo") return row.ffoPeriodEnd ?? null;
  const period = definitions[field][1];
  return period === "CLOSE" ? closeDate : period === "FY" ? row.fiscalEnd : row.periodEnd;
}

export const metrics = METRICS.map((field) => {
  const [id, period, unit, formula] = definitions[field];
  const history = ["revenue", "ebitda", "margin"].includes(field);
  return {
    id,
    field,
    label: METRIC_INFO[field].label.replace("$m", "USD"),
    unit,
    formula: formula + (history ? " · FY and quarterly requests use unadjusted statements." : ""),
    periods: history ? [period, "FYyyyy", "FYyyyyQn"] : [period],
  };
});
export const catalog = [
  ...metrics,
  {
    id: "FCF",
    label: "Free cash flow",
    unit: "USD",
    formula: "Operating cash flow plus signed capex",
    periods: ["LTM", "FYyyyy", "FYyyyyQn"],
  },
];
export function scale(field: Metric) {
  const unit = definitions[field][2];
  return unit === "fraction" ? 100 : unit === "USD" ? 1e-6 : 1;
}
export function units(field: Metric) {
  const u = definitions[field][2];
  return u === "fraction" ? "%" : u === "USD" ? "$m" : u;
}

/** Excel uses the same unrounded screen values as the metric API, scaled only to the column unit. */
export function coverageRows(rows: ScreenRow[], fields: Metric[], origin: string) {
  return [
    [
      "Ticker",
      "Company",
      "Method",
      "Review",
      ...fields.map((k) => METRIC_INFO[k].short + " (" + units(k) + ")"),
      ...(fields.includes("priceToFfo") ? ["FFO period end"] : []),
      "Base DCF USD",
      "Peer EV / EBITDA USD",
      "Valuation link",
    ],
    ...rows.map((r) => [
      r.ticker,
      r.name,
      r.method,
      r.state,
      ...fields.map((k) => (r[k] == null ? null : r[k]! * scale(k))),
      ...(fields.includes("priceToFfo") ? [r.ffoPeriodEnd ?? null] : []),
      r.valuation?.dcf ?? null,
      r.valuation?.evEbitda ?? null,
      origin + "/company/" + r.ticker,
    ]),
  ];
}
