"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { CompanySearch, LegalLinks, ThemeToggle, UploadLink } from "@/components/shell/Rail";
import { Wordmark } from "@/components/shell/Wordmark";
import { Leader, SourcesColumn } from "@/components/shell/SourcesPanel";
import { useFootballField } from "@/components/tabs/useFootballField";
import { Exhibit } from "@/components/ui/Exhibit";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Sheet, type SheetCell, type SheetRow } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState, WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import type { SourcedValue } from "@/data/model";
import { caveatsFor } from "@/workspace/caveats";
import { multiple } from "@/workspace/format";
import { estimateNote, figureSource, periodLabel } from "@/workspace/tables/statements";
import { tape, term, type Term } from "@/workspace/terms";
import { TEAR_SHEET_COMPANIES } from "./companies";

const MILLION = 1_000_000;


/** Where a tear sheet's figure lives on the page, so a chart bar can select it. */
const CELL = {
  dcf: "tear-figures/dcf/value",
  lbo: "tear-figures/sponsor/value",
  market: "tear-figures/price/value",
  comps: "tear-figures/comps/value",
} as const;

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const onDate = (iso: string): string => dateFormat.format(new Date(`${iso}T00:00:00Z`));

/** Clicks the cell a chart bar stands for, so the bar's figure is selected like any other. */
const selectCell = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

const model = (value: number | null | undefined, kind: SheetCell["kind"], formula: string, decimals?: number, terms?: Term[]): SheetCell =>
  typeof value === "number" && Number.isFinite(value)
    ? { value, kind, decimals, source: { kind: "model", formula, ...(terms ? { terms } : {}) } }
    : { value: null, kind, source: { kind: "missing", reason: `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` } };

/** One real company's valuation on a single page: the football field, the figures behind it, each traceable. */
function TearSheet() {
  const { company, quote, results, comps, fieldNotes, subject } = useWorkspace();
  const { field, titleFor } = useFootballField();
  const name = company.identity.name;
  const ticker = company.identity.ticker;
  const caveats = useMemo(() => caveatsFor(company, fieldNotes), [company, fieldNotes]);
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const balance = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const period = income ? periodLabel(income) : "Latest";

  const title = `${titleFor(field)}${quote && !quote.manual ? ` on ${onDate(quote.asOf)}` : ""}`;

  const chartRows: RangeRow[] = field.ranges.map((range) => {
    const cell = range.method === "comps" ? (range.id === "comps-evEbitda" ? CELL.comps : undefined) : CELL[range.method as keyof typeof CELL];
    return {
      key: range.id,
      label: range.label,
      basis: range.basis,
      low: range.low,
      high: range.high,
      ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "dcf" ? "Base case" : "Median" } : {}),
      context: range.method === "market",
      sample: range.illustrative,
      onSelect: cell ? selectCell(cell) : undefined,
    };
  });

  const rows = useMemo((): SheetRow[] => {
    const filed = (value: SourcedValue | null | undefined, label: string, line: string): SheetCell => ({
      value: value ? value.value / MILLION : null,
      kind: "millions",
      source: figureSource(company, value ?? null, `${label} is not available from the company's filings for this period.`, estimateNote(caveats, line, value, income)),
    });
    const evEbitda = comps.result.implied.find((range) => range.kind === "evEbitda");
    const sponsor = results.sponsorPrice.base;
    return [
      { key: "band-company", label: `${name}, ${period}, $ millions` },
      { key: "revenue", label: "Revenue", cells: [filed(income?.revenue, "Revenue", "revenue")] },
      { key: "ebitda", label: "EBITDA", cells: [filed(income?.ebitda, "EBITDA", "ebitda")] },
      { key: "netIncome", label: "Net income", cells: [filed(income?.netIncome, "Net income", "netIncome")] },
      { key: "netDebt", label: "Net debt", cells: [filed(balance?.netDebt, "Net debt", "netDebt")] },
      { key: "band-share", label: "Per share" },
      {
        key: "price",
        label: "Share price",
        cells: [
          quote
            ? { value: quote.price, kind: "perShare", source: quote.manual ? { kind: "input", basis: "Typed in the company bar." } : { kind: "market", source: quote.source, asOf: quote.asOf } }
            : { value: null, kind: "perShare", source: { kind: "missing", reason: "No price source is connected." } },
        ],
      },
      {
        key: "dcf",
        label: "DCF, base case",
        cells: [
          model(results.dcf.base.impliedSharePrice, "perShare", "Equity value ÷ diluted shares, in the base case of the discounted cash flow.", undefined,
            tape(term("Equity value, $ millions", results.dcf.base.equityValue, "millions", "model"), term("Diluted shares, millions", results.dcfAssumptions.base.dilutedShares, "shares", "reported", "÷")),
          ),
        ],
      },
      {
        key: "sponsor",
        label: "What a sponsor pays for 20% a year",
        cells: [model(sponsor.atMinimumReturn, "perShare", "The entry price at which the buyout returns 20% a year, solved by search.")],
      },
      {
        key: "comps",
        label: `Peers' median EV / EBITDA${evEbitda ? `, ${multiple(evEbitda.mid.multiple)}` : ""}`,
        cells: [
          model(evEbitda?.mid.perShare, "perShare", "The peers' median EV / EBITDA applied to this company's EBITDA, less its net debt and other claims, over its diluted shares.", undefined,
            tape(
              term("Peers' median EV / EBITDA", evEbitda?.mid.multiple, "multiple", "model"),
              term("EBITDA, $ millions", income?.ebitda ? income.ebitda.value / MILLION : null, "millions", income?.ebitda?.source.kind === "derived" ? "derived" : "reported", "×"),
              term("Net debt and other claims", subject.netDebtAndOtherClaims !== null ? subject.netDebtAndOtherClaims / MILLION : null, "millions", "derived", "−"),
              term("Diluted shares, millions", subject.dilutedShares !== null ? subject.dilutedShares / MILLION : null, "shares", "reported", "÷"),
            ),
          ),
        ],
      },
    ];
  }, [company, caveats, income, balance, comps, results, quote, name, period, subject]);

  return (
    <section aria-labelledby="tear-title">
      <h1 id="tear-title" className="max-w-[44ch] text-title leading-tight font-semibold text-balance max-[47.5rem]:text-head max-[47.5rem]:leading-snug">
        {title}
      </h1>
      <p className="mt-2 max-w-[68ch] text-lead text-ink-2 [text-wrap:pretty]">
        A page from the app, working: {name} valued on its own SEC filings by a discounted cash flow, a leveraged buyout and
        its trading peers. Select any figure, or a bar, to see the filing or the formula behind it.
      </p>
      <div className="mt-5 grid grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)] items-start gap-8 max-[68.75rem]:grid-cols-1">
        <div className="min-w-0 border-t border-ink pt-3">
          <RangeChart label={`Value per share of ${name} by method`} rows={chartRows} reference={quote ? { value: quote.price, label: "Market price" } : undefined} />
          {field.missing.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-note text-ink-3">
              {field.missing.map((entry) => (
                <li key={entry.id}>
                  {entry.method === "precedents"
                    ? "Precedent transactions are not on this chart: that method needs real deals, which the analyst enters, imports or has Claude read from an announcement in the app."
                    : `${entry.label}: ${entry.reason}`}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0">
          <Sheet id="tear-figures" caption={`Key figures for ${name}`} unit="" columns={[{ key: "value", label: ticker }]} rows={rows} />
          <p className="mt-2 text-note text-ink-3">
            Source: {name}&apos;s filings on SEC EDGAR; {quote ? `price from ${quote.source}, ${onDate(quote.asOf)}` : "no price"}; the app&apos;s
            models on their starting assumptions.
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link
          href={`/company/${ticker}`}
          className="inline-flex h-7 items-center rounded-control border border-field-border bg-paper px-2.5 font-semibold text-ink hover:bg-panel-strong"
        >
          Open {name} in the app
        </Link>
        <span className="text-ink-2">Seven views: the statements, comps, precedents, DCF, LBO, a memo, and an Excel workbook of it all.</span>
      </div>
    </section>
  );
}

/** How a figure's form says where it came from, with a real example of each from the open company. */
function SourceForms() {
  const { company, results, inputs, fieldNotes } = useWorkspaceAll();
  const caveats = useMemo(() => caveatsFor(company, fieldNotes), [company, fieldNotes]);
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const operatingEstimate = estimateNote(caveats, "operatingIncome", income?.operatingIncome, income);
  const latestYear = company.annual.incomeStatements.at(-1) ?? null;
  const ebitdaMargin = income?.ebitda && income.revenue ? income.ebitda.value / income.revenue.value : null;

  const rows: SheetRow[] = [
    {
      key: "reported",
      label: `Read from a filing: revenue, FY${latestYear?.fiscalYear ?? ""}`,
      cells: [
        {
          value: latestYear?.revenue ? latestYear.revenue.value / MILLION : null,
          kind: "millions",
          source: figureSource(company, latestYear?.revenue ?? null, "Revenue is not in the filings for this year."),
        },
      ],
    },
    {
      key: "derived",
      label: "Derived from filed figures: EBITDA margin",
      cells: [{ value: ebitdaMargin, kind: "percent", source: { kind: "derived", formula: "EBITDA ÷ revenue, last twelve months." } }],
    },
    {
      key: "estimated",
      // Only a company whose operating income is estimated shows the ring; the others say they have none to show.
      label: operatingEstimate
        ? "Estimated where a line is not filed: operating income"
        : `Estimated where a line is not filed: none at ${company.identity.ticker}, whose operating income is not estimated`,
      cells: [
        {
          value: income?.operatingIncome ? income.operatingIncome.value / MILLION : null,
          kind: "millions",
          source: figureSource(company, income?.operatingIncome ?? null, "Operating income is not available.", operatingEstimate),
        },
      ],
    },
    {
      key: "input",
      label: "An assumption you can change: terminal growth",
      cells: [{ value: inputs.dcf.terminalGrowthRate, kind: "percent", decimals: 2, source: { kind: "input", basis: "A starting assumption on the DCF tab, editable there." } }],
    },
    {
      key: "model",
      label: "Computed by a model: DCF enterprise value",
      cells: [model(results.dcf.base.enterpriseValue, "millions", "Present value of the projected free cash flows + present value of the terminal value.")],
    },
  ];

  return (
    <Exhibit
      title="Every figure shows where it came from, by its form"
      description="Green is read from a filing or a market price; italic is derived from filed figures; a ring marks an estimate; blue is an assumption you can change; upright ink is a model's result. Select one to see its filing, tag and period, or its formula."
      source="Source: the open company's filings on SEC EDGAR and the app's models."
    >
      <div className="max-w-[46rem]">
        <Sheet id="tear-forms" caption="How a figure's source is shown" unit="$ millions, except where marked" columns={[{ key: "value", label: company.identity.ticker }]} rows={rows} />
      </div>
    </Exhibit>
  );
}

/** The workspace values and the store's inputs together. */
function useWorkspaceAll() {
  const workspace = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  return { ...workspace, inputs };
}

interface LedgerRow {
  claim: string;
  evidence: string;
}

/** How many companies open, and how many of those with one stated exception to a check, from the universe index. */
export interface Coverage {
  saved: number;
  withNotes: number;
  /** Open, with their statements or default figures failing a check: each page says why and leads with the comparables. */
  underReview?: number;
  /** Open, and valued on another lens than the DCF: regulated utilities, managed care, captive finance industrials. */
  differentLens?: number;
}

const ledger = ({ saved, withNotes, underReview = 0, differentLens = 0 }: Coverage): LedgerRow[] => [
  {
    claim: "Deal terms read by Claude are found in the text",
    evidence: "58 of 58 fields read correctly and none invented, on six acquisition announcements filed with the SEC (Claude Sonnet 5.5, Dec 8, 2026). Each figure comes with the passage it was read from; the app keeps it only if that passage is in the text and holds the number.",
  },
  {
    claim: "Every figure in a memo comes from the model",
    evidence: "Claude is given only the figures the app computed. The app then finds every figure in the memo among them and strikes out any it cannot; the five saved memos check clean.",
  },
  {
    claim: "The statements add up",
    evidence: `A company opens here only once it passes the same checks, among them that every balance sheet balances and every cash flow statement sums to the change in cash: ${saved} ${saved === 1 ? "company does" : "companies do"}${withNotes > 0 ? `, ${withNotes} of them with one stated exception` : ""}. Lines a company does not file are estimated and marked as estimates.${underReview > 0 ? ` The statements and the default answers are checked too: ${underReview} ${underReview === 1 ? "company opens" : "companies open"} with figures under review (a line in the wrong scale, capex above EBITDA, a DCF far from the price for a named reason), the reason on the page and the comparables leading.` : ""}${differentLens > 0 ? ` ${differentLens} ${differentLens === 1 ? "company is" : "companies are"} valued on a different lens, regulated utilities, managed care and captive finance industrials, with the comparables leading and the DCF beside them.` : ""}`,
  },
  {
    claim: "The models do not drift",
    evidence: "Golden files for the DCF and LBO engines are compared for exact equality, beside invariants such as sources equal uses and IRR setting the sponsor's cash flows to zero: more than 1,600 automated tests in all.",
  },
  {
    claim: "The Excel workbook agrees with the app",
    evidence: "Its DCF sheet is live formulas. Opened in Excel, its own recalculation gives the app's value per share to the cent.",
  },
];

/** The landing page: a working tear sheet in the app's own shell, then how it is traced, checked and built. */
function LandingPage({ companies, coverage, directory }: LandingProps) {
  const { company, store } = useWorkspace();
  const ticker = company.identity.ticker;
  const scrollRef = useRef<HTMLElement>(null);

  // Where there is room for the sources panel, the page opens with the DCF's base case selected,
  // so the line from a number to its source is drawn before anything is clicked.
  useEffect(() => {
    if (!window.matchMedia("(min-width: 73.8125rem)").matches) return;
    const frame = requestAnimationFrame(() => {
      if (!store.getState().selected) document.querySelector<HTMLButtonElement>(`[data-cell-id="${CELL.dcf}"]`)?.click();
    });
    return () => cancelAnimationFrame(frame);
  }, [store, ticker]);

  return (
    <div className="relative grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)_18.75rem] max-[73.75rem]:grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1">
      <div className="sticky top-0 z-30 h-dvh max-[47.5rem]:static max-[47.5rem]:h-auto">
        <nav aria-label="DeepValue" className="on-shell flex h-full flex-col bg-shell text-shell-ink max-[47.5rem]:h-auto border-r border-shell-rule max-[47.5rem]:border-r-0 max-[47.5rem]:border-b">
          <div className="flex h-16 shrink-0 items-center px-4 max-[47.5rem]:h-12">
            <Link href="/" aria-label="DeepValue, the first page">
              <Wordmark />
            </Link>
          </div>
          <div className="px-3 pb-4 max-[47.5rem]:pb-2">
            <CompanySearch />
            <UploadLink />
          </div>
          <div className="px-3 max-[47.5rem]:pb-3">
            <p id="tear-sheet-companies" className="mb-1 px-2.5 text-note font-semibold text-shell-ink-2">
              Turn the tear sheet to
            </p>
            <ul aria-labelledby="tear-sheet-companies" className="max-[47.5rem]:flex max-[47.5rem]:flex-wrap max-[47.5rem]:gap-1">
              {TEAR_SHEET_COMPANIES.map((entry) => {
                const current = entry === ticker;
                const label = companies.find((item) => item.ticker === entry)?.name ?? entry;
                return (
                  <li key={entry}>
                    <Link
                      href={entry === TEAR_SHEET_COMPANIES[0] ? "/" : `/?company=${entry}`}
                      scroll={false}
                      aria-current={current ? "page" : undefined}
                      className={`flex h-8 items-center gap-2 rounded-control px-2.5 ${
                        current ? "bg-shell-ink font-semibold text-shell" : "text-shell-ink-2 hover:bg-shell-raised hover:text-shell-ink"
                      }`}
                    >
                      <span className="w-11 shrink-0 font-semibold">{entry}</span>
                      <span className="truncate max-[47.5rem]:hidden">{label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="mt-auto shrink-0 space-y-3 border-t border-shell-rule px-3 py-3 max-[47.5rem]:hidden">
            <ThemeToggle />
            <p className="px-2 text-note leading-snug text-shell-ink-2 [text-wrap:pretty]">Educational tool. Not investment advice.</p>
          </div>
        </nav>
      </div>

      <div className="min-w-0">
        <main ref={scrollRef} className="px-6 pt-6 pb-12 max-[73.75rem]:pb-[calc(max(var(--sheet-h,0px),2.5rem)+1.5rem)] max-[47.5rem]:px-4 max-[47.5rem]:pt-4">
          <TearSheet />

          <div className="mt-12">
            <SourceForms />

            <Exhibit
              title="What has been checked, and how"
              description="Each claim the app makes about itself, and the evidence for it."
              source="Source: the project's test suite, its evaluation set of SEC announcements, and a check of the workbook in Excel."
            >
              <table className="w-full max-w-[60rem] border-t border-ink text-left">
                <caption className="sr-only">Claims and their evidence</caption>
                <tbody className="[&>tr]:border-b [&>tr]:border-rule">
                  {ledger(coverage).map((row) => (
                    <tr key={row.claim} className="align-top">
                      <th scope="row" className="w-[17rem] py-2 pr-6 font-semibold text-ink max-[47.5rem]:block max-[47.5rem]:w-auto max-[47.5rem]:pb-0">
                        {row.claim}
                      </th>
                      <td className="py-2 text-ink-2 [text-wrap:pretty] max-[47.5rem]:block max-[47.5rem]:pt-0.5">{row.evidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Exhibit>

            <Exhibit
              title="Built on public filings, with Claude where reading is the work"
              source="Source: the project's README and code."
            >
              <div className="grid max-w-[68rem] grid-cols-3 gap-8 max-[68.75rem]:grid-cols-1 max-[68.75rem]:gap-4">
                <div>
                  <h3 className="font-semibold text-ink">The figures</h3>
                  <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
                    Statements come from SEC EDGAR&apos;s XBRL data, mapped to one statement model with the filing, tag and period of every line
                    kept. Reference rates come from the US Treasury and Aswath Damodaran&apos;s published data sets, each with its date.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-ink">The models</h3>
                  <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
                    The DCF, buyout, comparables, precedents and football field are pure TypeScript functions with no network and no clock, so
                    every result can be tested and every edit recomputes all of them at once, in all three cases.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-ink">Claude</h3>
                  <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
                    Claude reads a company&apos;s statements from its uploaded annual report, reads deal terms from announcements and writes a
                    memo from the model&apos;s results, on the server. None is trusted as given: code checks every figure against its source
                    before it is used.
                  </p>
                </div>
              </div>
            </Exhibit>

            {directory}
          </div>

          <footer className="mt-4 border-t border-rule pt-3 text-note text-ink-3">
            <p>
              An educational tool, not investment advice. Figures are from public filings and may contain errors; check them against the
              filings before relying on them.
            </p>
            <LegalLinks className="mt-2 text-ink-3" />
          </footer>
        </main>
        <footer className="on-shell hidden bg-shell px-3 py-4 text-shell-ink max-[47.5rem]:block">
          <ThemeToggle />
          <p className="mt-2 px-2 text-note leading-snug text-shell-ink-2">Educational tool. Not investment advice.</p>
          <LegalLinks className="mt-2 px-2 text-shell-ink-2" />
        </footer>
      </div>

      <SourcesColumn headline={CELL.dcf} readOnly />
      <Leader scrollContainer={scrollRef} view={`landing-${ticker}`} />
    </div>
  );
}

interface LandingProps {
  /** The names of the companies the tear sheet can turn to. */
  companies: { ticker: string; name: string }[];
  coverage: Coverage;
  /** The directory of every company, drawn on the server so the index is not sent to the browser. */
  directory: ReactNode;
}

export function Landing({ data, ...props }: LandingProps & { data: WorkspaceData }) {
  return (
    <WorkspaceProvider key={data.company.identity.ticker} data={data}>
      <LandingPage {...props} />
    </WorkspaceProvider>
  );
}

