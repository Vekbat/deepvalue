// =============================================================================
// THE INSURER VIEWS' TABLES: UNDERWRITING AND CAPITAL
// The fourth tab's rows: the combined ratio split into losses, expenses and
// prior-year reserve development by year, premiums growth, the investment
// side (net investment yield, investments and reserves to equity), and the
// capital rule (premiums to equity, or equity to assets for life insurers, held
// at the five-year median) with the excess or shortfall and the buyback
// capacity it leaves. Amounts open the filing they are read from; ratios open
// their formula. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { UnderwritingYear } from "@/engines/equity/insurer";
import { combinedRatioApplies, statedRatioSource, type InsurerResults } from "@/workspace/kinds/insurer";
import { percent, type FigureKind } from "@/workspace/format";
import { periodLabel } from "@/workspace/tables/statements";
import { tape, term } from "@/workspace/terms";
import { BASIS_WORDS, CAPITAL_WORDS, capitalize, capitalKind, derivedCell, finite, insurerBlock, lineCell, m, modelCell, type InsurerStatement } from "./cells";

export interface UnderwritingColumn {
  year: UnderwritingYear;
  statement: InsurerStatement;
}

/** The underwriting years with the statement each is read from; the last twelve months only where later than the last fiscal year. */
export function underwritingColumns(results: InsurerResults, company: CompanyFinancials): UnderwritingColumn[] {
  const block = insurerBlock(company);
  if (!block) return [];
  const statements = [...block.annual, ...(block.ltm ? [block.ltm] : [])];
  const years = results.underwriting.years;
  if (years.length !== statements.length) return [];
  const last = block.annual.at(-1);
  return years.map((year, i) => ({ year, statement: statements[i]! })).filter((c) => !(c.statement.period === "LTM" && last && c.statement.date === last.date));
}

const header = (columns: UnderwritingColumn[]): SheetColumn[] => columns.map((c) => ({ key: `${c.statement.period}-${c.statement.date}`, label: periodLabel(c.statement) }));

const notFiled = (what: string) => `${what} is not tagged in the filings for this period, and the mapping could not derive it.`;

/** Premiums, the loss and expense ratios, the combined ratio against the tagged one, and reserve development, by year. */
export function underwritingTable(results: InsurerResults, company: CompanyFinancials): { columns: SheetColumn[]; rows: SheetRow[] } {
  const columns = underwritingColumns(results, company);
  if (!columns.length) return { columns: [], rows: [] };
  const applies = results.underwriting.combinedRatioApplies;
  const line = (key: string, label: string, pick: (s: InsurerStatement) => SourcedValue | null, style?: SheetRow["style"], scale: "millions" | "percent" = "millions"): SheetRow | null => {
    const values = columns.map((c) => pick(c.statement));
    return values.some((v) => v !== null) ? { key, label, style, cells: values.map((v) => lineCell(company, v, scale, notFiled(label))) } : null;
  };
  const ratio = (key: string, label: string, pick: (y: UnderwritingYear) => number | null, formula: string, style?: SheetRow["style"], missing?: (y: UnderwritingYear) => string, decimals = 1): SheetRow | null => {
    const cells = columns.map((c) => derivedCell(pick(c.year), "percent", formula, decimals, undefined, missing?.(c.year) ?? `${formula} cannot be computed: a line it needs is not filed for this period.`));
    return cells.some((cell) => cell.value !== null) ? { key, label, style, cells } : null;
  };
  const lifeLines = !combinedRatioApplies(results.family);
  const claimsLabel = lifeLines ? "Policyholder benefits and claims" : "Losses and loss adjustment expenses";
  const rows: (SheetRow | null)[] = [
    { key: "section-premiums", label: "Premiums" },
    line("premiumsEarned", "Premiums earned", (s) => s.premiumsEarned, "total"),
    ratio("premiumsGrowth", "Growth on the year before", (y) => y.premiumsGrowth, "Premiums earned ÷ the same twelve months a year earlier − 1", "ratio", () => "Premiums earned a year earlier are not filed."),
    { key: "section-ratios", label: applies ? "Combined ratio" : "Underwriting ratios, for reference" },
    line("claims", claimsLabel, (s) => s.claimsIncurred),
    ratio("lossRatio", lifeLines ? "Benefits and claims to premiums" : "Loss ratio", (y) => y.lossRatio, `${claimsLabel} ÷ premiums earned`, "ratio"),
    line("acquisitionCosts", "Acquisition costs", (s) => s.acquisitionCosts),
    line("otherUnderwritingExpense", "Other underwriting expense", (s) => s.otherUnderwritingExpense),
    ratio(
      "expenseRatio",
      "Expense ratio",
      (y) => y.expenseRatio,
      "Underwriting expense (acquisition costs + other underwriting expense, or the filer's one line for both) ÷ premiums earned",
      "ratio",
      () => "Neither acquisition costs nor other underwriting expense is filed for this period.",
    ),
  ];
  if (applies) {
    rows.push(
      ratio("combinedRatio", "Combined ratio, whole company (derived)", (y) => y.combinedRatio, "Loss ratio + expense ratio, on the whole company's statements", "total"),
      line("reportedCombinedRatio", "Combined ratio, as the company tags it", (s) => (s.combinedRatio && s.combinedRatio.source.kind !== "derived" ? s.combinedRatio : null), "ratio", "percent"),
      (() => {
        const cells = columns.map((c) =>
          modelCell(
            c.year.combinedRatioGap !== null ? c.year.combinedRatioGap * 100 : null,
            "number",
            "Derived combined ratio − the tagged one, in percentage points. The company's own ratio may net fees or add charges ours does not.",
            1,
            undefined,
            "The company tags no combined ratio for this period.",
          ),
        );
        return cells.some((cell) => cell.value !== null) ? ({ key: "gap", label: "Derived less tagged, points", style: "ratio", cells } satisfies SheetRow) : null;
      })(),
    );
  }
  if (applies) {
    const cells = columns.map((c) => derivedCell(m(c.year.underwritingResult), "millions", "Premiums earned − losses − underwriting expense.", 0));
    if (cells.some((cell) => cell.value !== null)) rows.push({ key: "underwritingResult", label: "Underwriting result", style: "total", cells });
  }
  rows.push(
    { key: "section-development", label: "Reserve development" },
    line("priorYearDevelopment", "Prior-year development (adverse +, favourable −)", (s) => s.priorYearDevelopment),
    ratio("developmentRatio", "Development, points of premium", (y) => y.priorYearDevelopmentRatio, "Prior-year development ÷ premiums earned: negative is favourable", "ratio"),
    ...(applies ? [ratio("accidentYear", "Accident-year combined ratio", (y) => y.accidentYearCombinedRatio, "Combined ratio − prior-year development ratio: the year's own underwriting", "total")] : []),
  );
  const kept = rows.filter((row): row is SheetRow => row !== null);
  // A band with nothing under it is dropped.
  const out = kept.filter((row, i) => !(row.key.startsWith("section-") && (i === kept.length - 1 || kept[i + 1]!.key.startsWith("section-"))));
  return { columns: header(columns), rows: out };
}

/** Net investment income and its yield, and investments, reserves and premiums against the equity basis, by year. */
export function investmentTable(results: InsurerResults, company: CompanyFinancials): { columns: SheetColumn[]; rows: SheetRow[] } {
  const columns = underwritingColumns(results, company);
  if (!columns.length) return { columns: [], rows: [] };
  const words = BASIS_WORDS[results.settings.equityBasis];
  const line = (key: string, label: string, pick: (s: InsurerStatement) => SourcedValue | null, style?: SheetRow["style"]): SheetRow | null => {
    const values = columns.map((c) => pick(c.statement));
    return values.some((v) => v !== null) ? { key, label, style, cells: values.map((v) => lineCell(company, v, "millions", notFiled(label))) } : null;
  };
  const each = (key: string, label: string, pick: (y: UnderwritingYear) => number | null, kind: FigureKind, formula: (y: UnderwritingYear) => string, style?: SheetRow["style"], decimals?: number): SheetRow | null => {
    const cells = columns.map((c) => derivedCell(pick(c.year), kind, formula(c.year), decimals, undefined, `${formula(c.year)} cannot be computed: a figure it needs is not filed for this period.`));
    return cells.some((cell) => cell.value !== null) ? { key, label, style, cells } : null;
  };
  const rows = [
    { key: "section-income", label: "Investment income" },
    line("netInvestmentIncome", "Net investment income", (s) => s.netInvestmentIncome),
    line("investments", "Total investments", (s) => s.investments),
    each("averageInvestments", "Average investments", (y) => m(y.averageInvestments), "millions", (y) => (y.investmentYieldBasis === "closing" ? "Closing investments (the opening is not filed)" : "(Opening + closing investments) ÷ 2"), "indent", 0),
    each("netInvestmentYield", "Net investment yield", (y) => y.netInvestmentYield, "percent", () => "Net investment income ÷ average investments", "total", 2),
    line("realizedGains", "Net investment gains (losses) in net income", (s) => s.realizedGains),
    { key: "section-leverage", label: `Leverage on ${words.book}` },
    each("investmentLeverage", "Investments to equity", (y) => y.investmentLeverage, "multiple", () => `Investments ÷ ${words.book}`, "total", 1),
    line("reserves", combinedRatioApplies(results.family) ? "Loss reserves" : "Policy reserves", (s) => s.reserves),
    each("reservesToEquity", "Reserves to equity", (y) => y.reservesToEquity, "multiple", () => `Reserves ÷ ${words.book}`, "ratio", 2),
    each("premiumsToEquity", "Premiums to equity", (y) => y.premiumsToEquity, "multiple", () => `Premiums earned ÷ ${words.book}`, "ratio", 2),
  ].filter((row): row is SheetRow => row !== null);
  const out = rows.filter((row, i) => !(row.key.startsWith("section-") && (i === rows.length - 1 || rows[i + 1]!.key.startsWith("section-"))));
  return { columns: header(columns), rows: out };
}

/** Each fiscal year's capital ratio and the five-year median that sets the target. */
export function capitalRuleTable(results: InsurerResults): { columns: SheetColumn[]; rows: SheetRow[] } {
  const f = results.figures;
  if (!f || !f.periods.length) return { columns: [], rows: [] };
  const basis = results.capital.basis;
  const equityBasis = results.settings.equityBasis;
  const words = BASIS_WORDS[equityBasis];
  const capital = CAPITAL_WORDS[basis];
  const rule = results.capital.rule;
  const ck = capitalKind(basis);
  const periods = f.periods;
  const used = new Set(rule?.ratios.map((r) => r.fiscalYear) ?? []);
  const columns: SheetColumn[] = periods.map((p) => ({ key: `fy${p.fiscalYear}`, label: `FY${p.fiscalYear}`, base: used.has(p.fiscalYear) }));
  const equity = (p: (typeof periods)[number]) => (equityBasis === "book" ? p.commonEquity : p.bookExAoci);
  const base = (p: (typeof periods)[number]) => (basis === "premiumsToEquity" ? p.premiumsEarned : p.assetsNetOfSeparateAccounts);
  const ratioFor = (fiscalYear: number) => rule?.ratios.find((r) => r.fiscalYear === fiscalYear)?.ratio ?? null;
  const stated = (p: (typeof periods)[number]): number | null => {
    const e = equity(p);
    const b = base(p);
    if (!finite(e) || !finite(b) || e <= 0 || b <= 0) return null;
    return basis === "premiumsToEquity" ? b / e : e / b;
  };
  const rows: SheetRow[] = [
    {
      key: "equity",
      label: `${capitalize(words.book)} at the year end`,
      cells: periods.map((p) => derivedCell(m(equity(p)), "millions", equityBasis === "book" ? "Common equity at the year end." : "Common equity − AOCI at the year end.", 0, undefined, `${capitalize(words.book)} is not filed for FY${p.fiscalYear}.`)),
    },
    {
      key: "base",
      label: basis === "premiumsToEquity" ? "Premiums earned over the year" : "Total assets less separate account assets",
      cells: periods.map((p) => derivedCell(m(base(p)), "millions", basis === "premiumsToEquity" ? "Premiums earned for the fiscal year." : "Total assets − separate account assets (the policyholders' money) at the year end.", 0, undefined, `Not filed for FY${p.fiscalYear}.`)),
    },
    {
      key: "ratio",
      label: capital.label,
      style: "total",
      // The years in the median are marked by their heavier column headers and in each cell's note, not reversed:
      // reversal is kept for the cell that is the answer.
      cells: periods.map((p) =>
        derivedCell(
          ratioFor(p.fiscalYear) ?? stated(p),
          ck.kind,
          `${basis === "premiumsToEquity" ? `Premiums earned ÷ ${words.book}.` : `${capitalize(words.book)} ÷ (total assets − separate account assets).`}${used.has(p.fiscalYear) ? " One of the years the target is the median of." : " Left out of the target's median."}`,
          ck.decimals,
          undefined,
          `A figure the ratio needs is not filed for FY${p.fiscalYear}.`,
        ),
      ),
    },
  ];
  // On book as filed, premiums to equity excluding AOCI for reference: the target and today's ratio stay on the basis the value is built on (K10 round 1, decision 7).
  if (basis === "premiumsToEquity" && equityBasis === "book") {
    rows.push({
      key: "ratioExAoci",
      label: `${capital.label} excluding AOCI, for reference`,
      style: "ratio",
      cells: periods.map((p) =>
        derivedCell(
          finite(p.premiumsEarned) && finite(p.bookExAoci) && p.bookExAoci > 0 && p.premiumsEarned > 0 ? p.premiumsEarned / p.bookExAoci : null,
          ck.kind,
          "Premiums earned ÷ book excluding AOCI: shown for reference. The target and today's ratio are both on book as filed, the basis the value is built on, so AOCI's swings (2022) move the history and today's ratio alike.",
          ck.decimals,
          undefined,
          `Book excluding AOCI or premiums are not filed for FY${p.fiscalYear}.`,
        ),
      ),
    });
  }
  if (rule && rule.target !== null) {
    rows.push({
      key: "median",
      label: rule.leftOut.length ? `Median of the ${rule.years} years with positive net income: the target by the rule` : `Median of the last ${rule.years} fiscal years: the target by the rule`,
      style: "ratio",
      cells: periods.map((_, i) =>
        i === periods.length - 1
          ? modelCell(
              rule.target,
              ck.kind,
              `The median of ${rule.ratios.map((r) => `FY${r.fiscalYear}`).join(", ")}'s ${capital.label.toLowerCase()} (the heavier columns)` +
                (rule.leftOut.length ? `; ${rule.leftOut.map((r) => `FY${r.fiscalYear}`).join(" and ")} left out, as net income to common was not positive: a loss depletes equity.` : "."),
              ck.decimals,
            )
          : null,
      ),
    });
  }
  return { columns, rows };
}

export const POSITION_COLUMN: SheetColumn[] = [{ key: "value", label: "Latest" }];

/** Equity today against what the target needs on today's premiums or assets, and what it adds to the value. */
export function capitalPositionRows(results: InsurerResults): SheetRow[] {
  const f = results.figures;
  if (!f) return [];
  const pos = results.capital.position;
  const basis = results.capital.basis;
  const words = BASIS_WORDS[results.settings.equityBasis];
  const capital = CAPITAL_WORDS[basis];
  const ck = capitalKind(basis);
  const target = results.settings.capitalTarget;
  const targetCell: SheetCell = finite(target)
    ? { value: target, kind: ck.kind, decimals: ck.decimals, source: { kind: "input", basis: "A setting on the Excess return tab: the five-year median, unless you have changed it." } }
    : derivedCell(null, ck.kind, "", ck.decimals, undefined, "No fiscal year's ratio can be measured, so there is no capital target.");
  return [
    { key: "equity", label: `${capitalize(words.book)}, ${f.latest.isLtm ? "latest quarter end" : f.latest.label}`, cells: [derivedCell(m(results.equity), "millions", equityBasis(results), 0)] },
    {
      key: "base",
      label: basis === "premiumsToEquity" ? `Premiums earned, ${f.latest.isLtm ? "last twelve months" : f.latest.label}` : "Total assets less separate account assets",
      cells: [derivedCell(m(pos?.base ?? (basis === "premiumsToEquity" ? f.current.premiumsEarned : f.current.assetsNetOfSeparateAccounts)), "millions", capital.base + ".", 0)],
    },
    {
      key: "stated",
      label: `${capital.label} today`,
      style: "total",
      cells: [derivedCell(pos?.stated, ck.kind, basis === "premiumsToEquity" ? `Premiums earned ÷ ${words.book}.` : `${capitalize(words.book)} ÷ (total assets − separate account assets).`, ck.decimals)],
    },
    { key: "target", label: "Target the payout holds", style: "ratio", cells: [targetCell] },
    { key: "required", label: "Equity the target needs", cells: [modelCell(m(pos?.required), "millions", `${capital.equityNeeds}.`, 0)] },
    {
      key: "excess",
      label: pos && pos.excess < 0 ? "Shortfall against the target" : "Equity above the target",
      style: "total",
      cells: [modelCell(m(pos?.excess), "millions", `${capitalize(words.book)} − equity the target needs; negative for a shortfall.`, 0, tape(term(capitalize(words.book), m(pos?.held), "millions", "derived"), term("Equity the target needs", m(pos?.required), "millions", "model", "−")))],
    },
    {
      key: "excessPerShare",
      label: "Per share, in the value",
      cells: [
        modelCell(
          results.capital.excessPerShare,
          "perShare",
          results.settings.addExcessCapital
            ? "Equity above the target ÷ shares: added to the excess return at face. A shortfall is shown, not taken off: the target is the company's own history, not a regulatory requirement."
            : "Zero: excess capital is not added to the value (a setting on the Excess return tab).",
          undefined,
          undefined,
          "No share count is filed.",
        ),
      ],
    },
  ];
}

const equityBasis = (results: InsurerResults): string => (results.settings.equityBasis === "book" ? "Common equity at the period end." : "Common equity − AOCI at the period end.");

/** What the coming year could return: excess today, next year's earnings beyond growth, less dividends. */
export function payoutRows(results: InsurerResults): SheetRow[] {
  const p = results.capital.payout;
  if (!p) return [];
  const mm = (value: number) => value / 1e6;
  return [
    { key: "excessToday", label: "Equity above the target today", cells: [modelCell(mm(p.excessToday), "millions", "Equity above the target, where positive; a shortfall is not paid out.", 0)] },
    { key: "distributable", label: "Plus next year's earnings beyond growth", style: "indent", cells: [modelCell(mm(p.distributableNextYear), "millions", "Year 1's earnings − what growth at the target needs: the excess return's year-1 payout.", 0)] },
    { key: "dividends", label: "Less dividends at today's rate", style: "indent", cells: [modelCell(-mm(p.dividends), "millions", "Dividends declared per share × shares outstanding.", 0)] },
    { key: "buybacks", label: "Buyback capacity, next year", style: "total", cells: [modelCell(mm(p.buybacks), "millions", "Excess today + distributable next year − dividends, floored at zero.", 0)] },
    { key: "share", label: "As a share of market value", style: "ratio", cells: [modelCell(p.shareOfMarketValue, "percent", "Buyback capacity ÷ equity market value.", 1, undefined, "No share price is available.")] },
    { key: "retired", label: "Shares it would retire (millions)", cells: [modelCell(m(p.sharesRetired), "shares", "Buyback capacity ÷ share price.", undefined, undefined, "No share price is available.")] },
  ];
}

export const STATED_COLUMNS: SheetColumn[] = [
  { key: "stated", label: "Stated" },
  { key: "ours", label: "Ours, whole company" },
  { key: "gap", label: "Ours less stated, points" },
];

/**
 * The combined ratio the company's 10-K states (one row each: Hartford states two segments), against ours for the same
 * fiscal year. Ours is the model's; the stated one is shown with its basis and its words.
 */
export function statedRatioRows(results: InsurerResults): SheetRow[] {
  return results.underwriting.stated.map((entry) => ({
    key: `stated-${entry.segment ?? entry.basis}`,
    label: `${capitalize(entry.scope)}, ${entry.fiscalYear}`,
    cells: [
      { value: entry.value, kind: "percent", decimals: 1, source: statedRatioSource(entry) },
      derivedCell(
        entry.ours,
        "percent",
        "Our combined ratio for the year: (claims + acquisition costs + other underwriting expense) ÷ premiums earned, on the whole company's statements",
        1,
        undefined,
        results.underwriting.combinedRatioApplies
          ? "The year's claims, expenses or premiums are not filed, so no combined ratio is worked out."
          : "No combined ratio is worked out from the consolidated statements (the note above says why).",
      ),
      modelCell(
        entry.gap !== null ? entry.gap * 100 : null,
        "number",
        `Ours − stated, in percentage points. The stated ratio covers ${entry.basisLabel}${entry.note ? `. ${entry.note}` : ""}`,
        1,
        undefined,
        "Without our ratio there is no gap to show.",
      ),
    ],
  }));
}

/** The stated ratios' headline: what the company states, on what basis, against ours. */
export function statedRatioTitle(results: InsurerResults, name: string): string {
  const stated = results.underwriting.stated;
  if (!stated.length) return `${name}'s 10-K states no combined ratio`;
  const parts = stated.map((e) => `${percent(e.value)} for ${e.scope}`);
  const states = `${name}'s 10-K states ${parts.join(" and ")} for ${stated[0]!.fiscalYear}`;
  const gaps = stated.filter((e) => e.gap !== null);
  if (!gaps.length) return `${states}; no whole-company ratio is worked out to set beside it`;
  if (gaps.length === 1) {
    const g = gaps[0]!.gap!;
    return `${states}; ours, on the whole company, is ${percent(gaps[0]!.ours)}${Math.abs(g) < 0.0005 ? ", the same" : `, ${Math.abs(g * 100).toFixed(1)} points ${g > 0 ? "higher" : "lower"}`}`;
  }
  return `${states}; ours, on the whole company, is ${percent(gaps[0]!.ours)}`;
}

/** The underwriting's headline in a sentence: the latest combined ratio and its median, or, for a life insurer, why there is none. */
export function underwritingTitle(results: InsurerResults, name: string): string {
  const u = results.underwriting;
  const year = u.latest;
  if (!u.combinedRatioApplies) {
    const why =
      results.family === "amp"
        ? "most of its earnings are asset management and advice fees, and its insurance is life and annuity business"
        : results.family === "life"
          ? "a life insurer's benefits include the build of its policy reserves"
          : "its consolidated premiums and expenses are not one underwriting business's (the note below says why)";
    return `A combined ratio does not apply to ${name}: ${why}${year?.netInvestmentYield != null ? `; its investments yield ${percent(year.netInvestmentYield, 2)}` : ""}`;
  }
  if (!year || year.combinedRatio === null) return `No combined ratio can be derived from ${name}'s filings`;
  const when = year.label === "LTM" ? "over the last twelve months" : `in ${year.label}`;
  const median = u.medianCombinedRatio !== null ? `, against a ${u.medianYears}-year median of ${percent(u.medianCombinedRatio)}` : "";
  const margin = year.combinedRatio < 1 ? `an underwriting profit of ${percent(1 - year.combinedRatio)} of premiums` : `an underwriting loss of ${percent(year.combinedRatio - 1)} of premiums`;
  return `A whole-company combined ratio (derived) of ${percent(year.combinedRatio)} ${when}${median}: ${margin}`;
}
