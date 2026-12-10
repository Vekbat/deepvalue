"use client";

import { ArrowRight, FileUp, Minus, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { CompanySearch, LegalLinks, ThemeToggle } from "@/components/shell/Rail";
import { Leader, SourcesColumn } from "@/components/shell/SourcesPanel";
import { Wordmark } from "@/components/shell/Wordmark";
import { useFootballField } from "@/components/tabs/useFootballField";
import { RangeChart, type RangeRow } from "@/components/ui/RangeChart";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet, type SheetCell, type SheetRow } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState, WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import type { SourcedValue } from "@/data/model";
import { VALUATION_CASES, type ValuationCase } from "@/engines/shared/defaults";
import { caveatsFor } from "@/workspace/caveats";
import { multiple, percent } from "@/workspace/format";
import { netDebtAsValued } from "@/workspace/model";
import { claimsAhead } from "@/workspace/peers";
import { atStartingValues, setDcfSetting } from "@/workspace/store";
import { CASE_LABEL } from "@/workspace/tables/dcf";
import { estimateNote, figureSource, periodLabel } from "@/workspace/tables/statements";
import { tape, term, type Term } from "@/workspace/terms";
import { TEAR_SHEET_COMPANIES } from "./companies";
import { HeroTrace } from "./HeroTrace";
import { CompanyMark, Flag } from "./Mark";

const MILLION = 1_000_000;

/** Where a tear sheet's figure lives on the page, so a chart bar can select it. */
const CELL = {
  dcf: "tear-figures/dcf/value",
  lbo: "tear-figures/sponsor/value",
  market: "tear-figures/price/value",
  comps: "tear-figures/comps/value",
} as const;

/** Terminal growth moves a quarter point a step, between nothing and 5%. */
const GROWTH_STEP = 0.0025;
const GROWTH_RANGE = [0, 0.05] as const;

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

/** The tear sheet's figures, on the case in view: each a cell that shows its filing or its formula. */
function useTearRows(activeCase: ValuationCase): SheetRow[] {
  const { company, quote, results, comps, fieldNotes, subject, financials } = useWorkspace();
  const investmentsAsCash = useWorkspaceState((state) => state.inputs.investmentsAsCash);
  const dcfInputs = useWorkspaceState((state) => state.inputs.dcf);
  const name = company.identity.name;
  const caveats = useMemo(() => caveatsFor(company, fieldNotes), [company, fieldNotes]);
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const period = income ? periodLabel(income) : "Latest";
  // Net debt as the company's Overview and the DCF's bridge take it, not the filed debt less cash beside it.
  const netDebt = useMemo(() => netDebtAsValued(financials, { investmentsAsCash, dcf: dcfInputs }), [financials, investmentsAsCash, dcfInputs]);

  return useMemo((): SheetRow[] => {
    const filed = (value: SourcedValue | null | undefined, label: string, line: string): SheetCell => ({
      value: value ? value.value / MILLION : null,
      kind: "millions",
      source: figureSource(company, value ?? null, `${label} is not available from the company's filings for this period.`, estimateNote(caveats, line, value, income)),
    });
    const evEbitda = comps.result.implied.find((range) => range.kind === "evEbitda");
    // The comparables' own inputs: adjusted EBITDA and the claims ahead of the equity, as compsFor took them.
    const claims = claimsAhead(subject, investmentsAsCash);
    const sponsor = results.sponsorPrice[activeCase];
    const dcf = results.dcf[activeCase];
    const caseName = CASE_LABEL[activeCase].toLowerCase();
    return [
      { key: "band-company", label: `${name}, ${period}, $ millions` },
      { key: "revenue", label: "Revenue", cells: [filed(income?.revenue, "Revenue", "revenue")] },
      { key: "ebitda", label: "EBITDA", cells: [filed(income?.ebitda, "EBITDA", "ebitda")] },
      { key: "netDebt", label: "Net debt", cells: [model(netDebt.value, "millions", netDebt.formula, undefined, netDebt.terms)] },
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
        label: `DCF, ${caseName} case`,
        cells: [
          model(dcf.impliedSharePrice, "perShare", `Equity value ÷ diluted shares, in the ${caseName} case of the discounted cash flow.`, undefined,
            tape(term("Equity value, $ millions", dcf.equityValue, "millions", "model"), term("Diluted shares, millions", results.dcfAssumptions[activeCase].dilutedShares, "shares", "reported", "÷")),
          ),
        ],
      },
      {
        key: "sponsor",
        label: "What a sponsor pays for 20% a year",
        cells: [model(sponsor.atMinimumReturn, "perShare", `The entry price at which the buyout returns 20% a year in the ${caseName} case, solved by search.`)],
      },
      {
        key: "comps",
        label: `Peers' median EV / EBITDA${evEbitda ? `, ${multiple(evEbitda.mid.multiple)}` : ""}`,
        cells: [
          model(evEbitda?.mid.perShare, "perShare", "The peers' median EV / EBITDA applied to this company's EBITDA, less its net debt and other claims, over its diluted shares.", undefined,
            tape(
              term("Peers' median EV / EBITDA", evEbitda?.mid.multiple, "multiple", "model"),
              term(
                subject.ebitda !== null && income?.ebitda && Math.abs(subject.ebitda - income.ebitda.value) > 0.5 * MILLION ? "Adjusted EBITDA, $ millions" : "EBITDA, $ millions",
                subject.ebitda !== null ? subject.ebitda / MILLION : null,
                "millions",
                income?.ebitda?.source.kind === "reported" && subject.ebitda === income.ebitda.value ? "reported" : "derived",
                "×",
              ),
              term("Net debt and other claims", claims !== null ? claims / MILLION : null, "millions", "derived", "−"),
              term("Diluted shares, millions", subject.dilutedShares !== null ? subject.dilutedShares / MILLION : null, "shares", "reported", "÷"),
            ),
          ),
        ],
      },
    ];
  }, [company, caveats, income, comps, results, quote, name, period, subject, activeCase, netDebt, investmentsAsCash]);
}

/** The case in view and one assumption to change: the first thing on the page that answers back. */
function Controls() {
  const { store, results } = useWorkspace();
  const activeCase = useWorkspaceState((state) => state.inputs.activeCase);
  const growth = useWorkspaceState((state) => state.inputs.dcf.terminalGrowthRate);
  const wacc = results.dcf[activeCase].wacc.wacc;
  const step = (direction: 1 | -1) => (): void => {
    // A quarter point a step, stopping at the ends: from an edit of 2.60% the last step down lands on 0%, not 0.10%.
    const stepped = Math.round((growth + direction * GROWTH_STEP) * 10_000) / 10_000;
    const next = Math.min(GROWTH_RANGE[1], Math.max(GROWTH_RANGE[0], stepped));
    store.getState().edit((inputs) => setDcfSetting(inputs, "terminalGrowthRate", next));
  };
  const stepper =
    "grid size-8 place-items-center rounded-control border border-field-border bg-paper text-ink hover:bg-panel-strong disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-paper";

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <Segmented<ValuationCase>
        label="Case"
        value={activeCase}
        onChange={(value) => store.getState().setCase(value)}
        options={VALUATION_CASES.map((value) => ({ value, label: CASE_LABEL[value] }))}
      />
      <div role="group" aria-label="Terminal growth" className="flex items-center gap-2">
        <span className="text-ink-2">Terminal growth</span>
        <button type="button" aria-label="Lower terminal growth by a quarter point" className={stepper} onClick={step(-1)} disabled={growth <= GROWTH_RANGE[0] + 1e-9}>
          <Minus aria-hidden size={14} strokeWidth={2} />
        </button>
        <output aria-live="polite" className="w-14 text-center font-semibold text-input tabular-nums underline decoration-dotted underline-offset-4">
          {percent(growth, 2)}
        </output>
        <button type="button" aria-label="Raise terminal growth by a quarter point" className={stepper} onClick={step(1)} disabled={growth >= GROWTH_RANGE[1] - 1e-9}>
          <Plus aria-hidden size={14} strokeWidth={2} />
        </button>
      </div>
      {Number.isFinite(wacc) && <span className="text-ink-2 tabular-nums">WACC {percent(wacc, 2)}</span>}
    </div>
  );
}

/** One real company's valuation, live: the football field, the figures behind it, each traceable, and two controls. */
function Spread({ sectionRef }: { sectionRef: RefObject<HTMLElement | null> }) {
  const { company, quote, store } = useWorkspace();
  const activeCase = useWorkspaceState((state) => state.inputs.activeCase);
  // The bars, and the title that reads them, follow the case picked above them, as the table does.
  const { field, titleFor } = useFootballField(activeCase);
  const edited = useWorkspaceState((state) => !atStartingValues(state.inputs, state.defaults));
  const rows = useTearRows(activeCase);
  const name = company.identity.name;
  const ticker = company.identity.ticker;
  const title = `${titleFor(field)}${quote && !quote.manual ? ` on ${onDate(quote.asOf)}` : ""}`;

  const chartRows: RangeRow[] = field.ranges.map((range) => {
    const cell = range.method === "comps" ? (range.id === "comps-evEbitda" ? CELL.comps : undefined) : CELL[range.method as keyof typeof CELL];
    return {
      key: range.id,
      label: range.label,
      basis: range.basis,
      low: range.low,
      high: range.high,
      ...(range.mid !== null ? { mid: range.mid, midLabel: range.method === "dcf" ? `${CASE_LABEL[activeCase]} case` : "Median" } : {}),
      context: range.method === "market",
      sample: range.illustrative,
      onSelect: cell ? selectCell(cell) : undefined,
    };
  });

  return (
    <section ref={sectionRef} aria-labelledby="spread-title" className="min-w-0 px-[var(--landing-gutter)] py-12 max-[47.5rem]:py-8">
      <p className="landing-kicker">A live valuation, on {name}&apos;s own filings</p>
      <h2 id="spread-title" className="mt-2 max-w-[38ch] text-[clamp(1.25rem,1rem+1vw,1.875rem)] leading-[1.15] font-semibold tracking-[-0.02em] text-balance">
        {title}
      </h2>
      <div className="mt-6">
        <Controls />
      </div>
      <div className="landing-chart mt-7 border-t border-ink pt-3">
        <RangeChart label={`Value per share of ${name} by method`} rows={chartRows} reference={quote ? { value: quote.price, label: "Market price" } : undefined} />
      </div>
      <div className="mt-7 max-w-[40rem]">
        <Sheet id="tear-figures" caption={`Key figures for ${name}`} unit="" columns={[{ key: "value", label: ticker }]} rows={rows} />
        <p className="mt-2 text-note text-ink-3">
          Source: {name}&apos;s filings on SEC EDGAR; {quote ? `price from ${quote.source}, ${onDate(quote.asOf)}` : "no price"}; the app&apos;s models on
          their starting assumptions{edited ? ", as you changed them" : ""}. Select any figure, or a bar, to see where it comes from.
        </p>
      </div>
      <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
        <Link href={`/company/${ticker}`} className="landing-cta">
          {edited ? `Continue ${name} with your edits` : `Open ${name} in the app`}
          <ArrowRight aria-hidden size={16} strokeWidth={2} />
        </Link>
        {edited ? (
          <button type="button" onClick={() => store.getState().reset()} className="text-ink-2 underline decoration-rule-strong underline-offset-4 hover:text-ink">
            Back to the starting assumptions
          </button>
        ) : (
          <span className="max-w-[52ch] text-ink-2 [text-wrap:pretty]">
            Seven views: the statements, comparables, precedents, DCF, LBO, a memo, and an Excel workbook of it all.
          </span>
        )}
      </div>
    </section>
  );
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

/** A claim the app makes about itself, with its count set large and the evidence behind it. */
interface LedgerRow {
  figure: string;
  claim: string;
  evidence: string;
}

const ledger = ({ saved, withNotes, underReview = 0, differentLens = 0 }: Coverage): LedgerRow[] => [
  {
    figure: `${saved}`,
    claim: "Companies whose statements add up",
    evidence: `A company opens here only once every balance sheet balances and every cash flow statement sums to the change in cash. Lines a company does not file are estimated and marked as estimates${
      withNotes > 0 ? `; ${withNotes} open with a note on what their filings lack, such as a line not tagged or a short history` : ""
    }.${underReview > 0 ? ` ${underReview} open with figures under review, the reason on the page.` : ""}${
      differentLens > 0 ? ` ${differentLens} are valued on a different lens: utilities, managed care, captive finance.` : ""
    }`,
  },
  {
    figure: "58 of 58",
    claim: "Deal terms read correctly by Claude",
    evidence:
      "Fields read correctly and none invented, on six acquisition announcements filed with the SEC (Claude Sonnet 5.5, Dec 8, 2026). Each figure comes with the passage it was read from and is kept only if that passage holds the number: all 17 returned were.",
  },
  {
    figure: "1,600+",
    claim: "Automated tests, the models' golden files among them",
    evidence:
      "The DCF and LBO engines are compared to golden files for exact equality, beside invariants such as sources equal uses and the IRR setting the sponsor's cash flows to zero.",
  },
  {
    figure: "To the cent",
    claim: "The Excel workbook agrees with the app",
    evidence: "Its DCF sheet is live formulas. Opened in Excel, its own recalculation gives the app's value per share to the cent.",
  },
];

function Ledger({ coverage }: { coverage: Coverage }) {
  return (
    <section aria-labelledby="ledger-title" className="landing-band">
      <div className="landing-inner">
        <h2 id="ledger-title" className="landing-h2">
          What has been checked, and how
        </h2>
        <p className="landing-sub">Each claim the app makes about itself, and the evidence for it.</p>
        <div className="landing-ledger mt-8 grid grid-cols-4 border-t border-ink max-[68.75rem]:grid-cols-2 max-[35rem]:grid-cols-1">
          {ledger(coverage).map((row) => (
            <div key={row.claim} className="border-b border-rule py-5">
              <p className="text-[clamp(2rem,1.5rem+2vw,3.25rem)] leading-none font-semibold tracking-[-0.035em] tabular-nums">{row.figure}</p>
              <h3 className="mt-3 font-semibold">{row.claim}</h3>
              <p className="mt-1.5 text-ink-2 [text-wrap:pretty]">{row.evidence}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** How it is built, in three short columns, then the disclaimer. */
function Colophon() {
  return (
    <footer className="landing-band">
      <div className="landing-inner">
        <div className="grid grid-cols-3 gap-8 max-[68.75rem]:grid-cols-1 max-[68.75rem]:gap-5">
          <div>
            <h2 className="font-semibold">The figures</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              Statements come from SEC EDGAR&apos;s XBRL data, mapped to one statement model with the filing, tag and period of every line kept.
              Reference rates come from the US Treasury, central banks and Aswath Damodaran&apos;s published data sets, each with its date.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">The models</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              The DCF, buyout, comparables, precedents and football field are pure TypeScript functions with no network and no clock, so every
              result can be tested and every edit recomputes all of them at once, in all three cases.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">Claude</h2>
            <p className="mt-1 leading-relaxed text-ink-2 [text-wrap:pretty]">
              Claude reads a company&apos;s statements from its uploaded annual report, reads deal terms from announcements and writes a memo from
              the model&apos;s results, on the server. None is trusted as given: code checks every figure against its source before it is used.
            </p>
          </div>
        </div>
        <div className="mt-10 border-t border-rule pt-4 text-note text-ink-3">
          <p className="[text-wrap:pretty]">
            An educational tool, not investment advice. Figures are from public filings and may contain errors; check them against the filings
            before relying on them. Company marks identify the companies whose filings are read and imply no affiliation or endorsement.
          </p>
          <LegalLinks className="mt-2 text-ink-3" />
        </div>
      </div>
    </footer>
  );
}

interface LandingProps {
  /** The companies the example can turn to, with their names. */
  companies: { ticker: string; name: string }[];
  coverage: Coverage;
  /** The flag for each reporting currency an upload is discounted in at its own government's rate. */
  currencyFlags: { currency: string; flag: string }[];
  /** The featured companies' wall, drawn on the server. */
  wall: ReactNode;
  /** The upload band, drawn on the server. */
  upload: ReactNode;
  /** The directory of every company, drawn on the server so the index is not sent to the browser. */
  directory: ReactNode;
}

/** The landing page: a front page with the search first, then a live valuation, the companies, and the evidence. */
function LandingPage({ companies, coverage, currencyFlags, wall, upload, directory }: LandingProps) {
  const { company, store } = useWorkspace();
  const ticker = company.identity.ticker;
  // The leader line runs inside the live valuation's own column, then across to the sources panel.
  const scrollRef = useRef<HTMLElement>(null);

  // Where there is room for the sources panel, the page opens with the DCF's figure selected,
  // so the line from a number to its source is drawn before anything is clicked. Beside the panel a selection
  // does not scroll (only a rising sheet does), so the page stays on the search and focus stays where it is.
  useEffect(() => {
    if (!window.matchMedia("(min-width: 73.8125rem)").matches) return;
    const frame = requestAnimationFrame(() => {
      if (store.getState().selected) return;
      document.querySelector<HTMLButtonElement>(`[data-cell-id="${CELL.dcf}"]`)?.click();
    });
    return () => cancelAnimationFrame(frame);
  }, [store, ticker]);

  return (
    // Below the panel's breakpoint the sources bar, or the sheet it opens, sits over the foot of the page: the page ends above it.
    <div className="landing min-h-dvh bg-paper text-ink max-[73.75rem]:pb-[max(var(--sheet-h,0px),2.5rem)]">
      <a href="#main" className="sr-only z-50 rounded-control bg-paper px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the content
      </a>
      <header className="on-shell border-b border-shell-rule bg-shell text-shell-ink">
        <div className="landing-inner flex h-14 items-center gap-6 max-[30rem]:gap-3">
          <Link href="/" aria-label="DeepValue, the first page" className="mr-auto">
            <Wordmark />
          </Link>
          <span className="flex items-center gap-2 text-shell-ink-2 max-[56rem]:hidden">
            <Flag code="us" />
            {coverage.saved} S&amp;P 500 companies · SEC EDGAR
          </span>
          <a href="#directory" className="text-shell-ink-2 hover:text-shell-ink max-[30rem]:hidden">
            Companies
          </a>
          <Link href="/upload" className="text-shell-ink-2 hover:text-shell-ink max-[30rem]:hidden">
            Upload
          </Link>
          <div className="[&_button]:w-auto">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="outline-none">
        <section aria-labelledby="landing-title" className="landing-hero">
          <div className="landing-inner landing-hero-grid">
            <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-ink-2">
              <span className="flex items-center gap-1.5">
                <Flag code="us" /> SEC EDGAR · US dollars
              </span>
              <span aria-hidden className="h-3 w-px bg-rule-strong max-[40rem]:hidden" />
              <span className="landing-hero-currencies flex flex-wrap items-center gap-1.5">
                {currencyFlags.map((entry) => (
                  <Flag key={entry.currency} code={entry.flag} />
                ))}
                <span className="sr-only">; {currencyFlags.map((entry) => entry.currency).join(", ")}, </span>
                <span className="ml-0.5">or any annual report you upload, in its own currency</span>
              </span>
            </p>
            <h1 id="landing-title" className="landing-display mt-6">
              Every valuation method.
              <br />
              <span className="text-claret">Every number</span> traced to its filing.
            </h1>
            <p className="landing-hero-deck mt-6 max-w-[62ch] text-[clamp(0.9375rem,0.85rem+0.35vw,1.125rem)] leading-relaxed text-ink-2 [text-wrap:pretty]">
              A discounted cash flow, trading comparables, precedent transactions and a leveraged buyout for {coverage.saved} S&amp;P 500 companies, on
              one set of financials from their SEC filings. Select any figure to see the filing and tag it came from, or the formula that made it. No
              sign-up, no key.
            </p>
            <div className="landing-hero-search mt-8 flex max-w-[54rem] gap-3 max-[40rem]:flex-col">
              <div className="min-w-0 flex-1">
                <CompanySearch variant="hero" />
              </div>
              <Link href="/upload" className="landing-secondary">
                <FileUp aria-hidden size={17} strokeWidth={1.75} />
                Upload an annual report
              </Link>
            </div>
            <nav aria-label="Try a company" className="mt-4 flex flex-wrap items-center gap-2">
              <span className="mr-1 text-ink-2">Try</span>
              {TEAR_SHEET_COMPANIES.map((entry) => {
                const current = entry === ticker;
                const label = companies.find((item) => item.ticker === entry)?.name ?? entry;
                return (
                  <Link
                    key={entry}
                    href={entry === TEAR_SHEET_COMPANIES[0] ? "/" : `/?company=${entry}`}
                    scroll={false}
                    aria-current={current ? "true" : undefined}
                    title={label}
                    className="landing-chip"
                  >
                    <CompanyMark ticker={entry} name={label} className="h-4" />
                    <span className="font-semibold">{entry}</span>
                  </Link>
                );
              })}
              <Link href="/upload/example" className="landing-chip border-dashed" title="John Lewis plc's annual report, read from its PDF">
                <Flag code="gb" />
                <span className="font-semibold">John Lewis plc</span>
                <span className="text-ink-3">PDF</span>
              </Link>
            </nav>
            </div>
            <HeroTrace />
          </div>
        </section>

        <div className="landing-spread">
          <Spread sectionRef={scrollRef} />
          <div className="landing-sources">
            <SourcesColumn headline={CELL.dcf} readOnly />
          </div>
        </div>

        {wall}
        {upload}
        <Ledger coverage={coverage} />
        <div className="landing-band">
          <div className="landing-inner">{directory}</div>
        </div>
      </main>
      <Colophon />
      <Leader scrollContainer={scrollRef} view={`landing-${ticker}`} />
    </div>
  );
}

export function Landing({ data, ...props }: LandingProps & { data: WorkspaceData }) {
  return (
    // Kept per ticker like the company page, so an edit made here is there when the company opens.
    <WorkspaceProvider key={data.company.identity.ticker} data={data} persist>
      <LandingPage {...props} />
    </WorkspaceProvider>
  );
}
