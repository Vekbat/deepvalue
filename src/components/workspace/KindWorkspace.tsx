"use client";

// =============================================================================
// A KIND'S WORKSPACE
// The page frame for a bank, insurer, REIT or sum-of-the-parts company: the
// same rail, sources panel and leader line as the operating workspace, the
// kind's company bar, and the kind's seven views from the views registry. The
// address ids of the views are the operating workspace's; the labels of the
// value tab and the kind's own tool come from its spec.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { KindCompanyBar } from "@/components/shell/KindCompanyBar";
import { MarketHeader, Rail, ShellFoot, type ViewLink } from "@/components/shell/Rail";
import { useShell } from "@/components/shell/ShellContext";
import { Leader, SourcesColumn } from "@/components/shell/SourcesPanel";
import { KIND_VIEWS, type ViewId } from "@/components/tabs/kinds";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { savedSettings } from "@/workspace/kinds/session";
import { kindTabs } from "@/workspace/kinds";
import { CaseComparison } from "./CaseComparison";
import { workspaceSessionKey } from "@/workspace/session";
import { Notice, TextButton } from "@/components/ui/Notice";
import { FilingHoldNotice } from "@/components/ui/FilingHoldNotice";
import { FiledReleaseNotice } from "@/components/ui/FiledReleaseNotice";
import { HELD_VIEWS, HeldView } from "@/components/ui/HeldView";
import { statementBasis } from "@/data/universe/filingHolds";
import { KindProvider, useKindState, useKindWorkspace } from "./KindProvider";

const VIEW_IDS: ViewId[] = ["overview", "financials", "comps", "precedents", "dcf", "lbo", "memo"];

export function kindViewLinks(data: Pick<KindWorkspaceData, "kind" | "context">): ViewLink[] {
  const tabs = kindTabs(data.kind, data.context);
  const label: Record<ViewId, string> = {
    overview: "Overview",
    financials: "Financials",
    comps: "Comps",
    precedents: "Precedents",
    dcf: tabs.value,
    lbo: tabs.fourth,
    memo: "Memo",
  };
  return VIEW_IDS.map((id) => ({ id, label: label[id] }));
}

const isView = (id: string | null): id is ViewId => VIEW_IDS.includes(id as ViewId);
const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Frame({ initialView }: { initialView: ViewId }) {
  const data = useKindWorkspace();
  const session = useKindState((state) => state.session);
  const { company, quote, sources, kind } = data;
  const { store } = useShell();
  const views = KIND_VIEWS[kind];
  const links = kindViewLinks(data);
  const [view, setView] = useState<ViewId>(initialView);
  const scrollRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bar = barRef.current;
    const root = rootRef.current;
    if (!bar || !root) return;
    const measure = (): void => {
      const sticks = getComputedStyle(bar).position === "sticky";
      root.style.setProperty("--sheet-sticky-top", `${sticks ? bar.offsetHeight : 0}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const selectView = useCallback((id: string) => {
    if (!isView(id)) return;
    setView(id);
    const url = new URL(window.location.href);
    url.searchParams.set("view", id);
    window.history.pushState(null, "", url);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = (): void => {
      const requested = new URLSearchParams(window.location.search).get("view");
      setView(isView(requested) ? requested : "overview");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const viewLabel = links.find((entry) => entry.id === view)?.label ?? "";
  const pageTitle = `${company.identity.ticker} · ${viewLabel} · DeepValue`;
  useEffect(() => {
    const apply = (): void => {
      if (document.title !== pageTitle) document.title = pageTitle;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [pageTitle]);

  // Where there is room for the sources panel, a view opens with its headline figure selected.
  // A held issuer's valuation views are not shown, so there is no headline figure to open on.
  const held = Boolean(data.filingHold) && HELD_VIEWS.has(view);
  const headline = held ? null : views.headlineFigure[view] ?? null;
  useEffect(() => {
    if (!headline || !window.matchMedia("(min-width: 73.8125rem)").matches) return;
    let tries = 0;
    let timer = 0;
    const attempt = (): void => {
      const candidates = document.querySelectorAll<HTMLButtonElement>(`[data-cell-id^="${headline}"]`);
      const target = candidates[candidates.length - 1];
      if (target) return target.click();
      if (tries++ < 20) timer = window.setTimeout(attempt, 150);
    };
    timer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(timer);
  }, [view, headline, store]);

  const retrieved = dateFormat.format(new Date(company.source.retrievedAt));
  const dataLines = [
    sources.demoFinancials ? `Statements: saved data from SEC EDGAR, ${retrieved}` : `Statements: SEC EDGAR, live`,
    quote ? `Price: ${quote.source}${sources.demoPrices ? ", saved" : ""}` : "Price: none available",
  ];
  const Overview = views.overview;
  const Financials = views.financials;
  const Comps = views.comps;
  const Precedents = views.precedents;
  const Value = views.dcf;
  const Tool = views.lbo;
  const Memo = views.memo;

  return (
    <div ref={rootRef} className="valuation-shell">
      <a href="#work" className="sr-only z-50 rounded-control bg-paper px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the work
      </a>
      <MarketHeader valuation />
      <div ref={barRef} className="valuation-head">
        <KindCompanyBar />
        <Rail views={links} current={view} onSelect={selectView} />
      </div>
      <div className="min-w-0">
        <main id="work" ref={scrollRef} className="px-6 pt-5 pb-10 max-[73.75rem]:pb-[calc(max(var(--sheet-h,0px),2.5rem)+1.5rem)] max-[47.5rem]:px-4 max-[47.5rem]:pt-3">
          {session === "failed" && <Notice tone="error">This browser could not save your latest changes. Another tab may have saved work. Copy your edits before reloading.</Notice>}
          {data.previousCases.length > 0 && <CaseComparison previous={data.previousCases} current={savedSettings(data.settings)} />}
          {session === "restored" && (
            <div className="mb-4 max-w-[68ch]">
              <Notice action={<TextButton onClick={data.store.getState().reset}>Start again</TextButton>}>
                Your saved assumptions and peers for {company.identity.name} are back. They stay in this browser.
              </Notice>
            </div>
          )}
          {data.filingHold && <FilingHoldNotice hold={data.filingHold} id="filing-hold-heading" />}
          {!data.filingHold && data.filedReleases && <FiledReleaseNotice releases={data.filedReleases} basis={statementBasis(company)} />}
          {/* A held issuer shows no current valuation on any view: its valuation views wait for a reviewer's decision. */}
          {held ? (
            <HeldView name={company.identity.name} label={links.find((entry) => entry.id === view)!.label} view={view} hold={data.filingHold!} onOpen={selectView} />
          ) : (
            <>
              {view === "overview" && <Overview onOpen={selectView} />}
              {view === "comps" && <Comps />}
              {view === "precedents" && <Precedents />}
              {view === "dcf" && <Value />}
              {view === "lbo" && <Tool />}
            </>
          )}
          {view === "financials" && <Financials />}
          {view === "memo" && <Memo />}
        </main>
        <footer className="on-shell bg-shell px-4 py-4 text-shell-ink max-[73.75rem]:pb-20">
          <ShellFoot dataLines={dataLines} />
        </footer>
      </div>
      <SourcesColumn headline={headline} />
      <Leader scrollContainer={scrollRef} view={view} />
    </div>
  );
}

export function KindWorkspace({ data, initialView }: { data: KindWorkspaceData; initialView: string }) {
  const view = isView(initialView) ? initialView : "overview";
  return (
    <KindProvider key={workspaceSessionKey(data)} data={data} exportButton={KIND_VIEWS[data.kind].exportButton}>
      <Frame initialView={view} />
    </KindProvider>
  );
}
