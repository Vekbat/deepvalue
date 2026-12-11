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
import { Rail, ShellFoot, type ViewLink } from "@/components/shell/Rail";
import { useShell } from "@/components/shell/ShellContext";
import { Leader, SourcesColumn } from "@/components/shell/SourcesPanel";
import { KIND_VIEWS, type ViewId } from "@/components/tabs/kinds";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { kindTabs } from "@/workspace/kinds";
import { KindProvider, useKindWorkspace } from "./KindProvider";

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
  const headline = views.headlineFigure[view] ?? null;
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
    <div ref={rootRef} className="relative grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)_18.75rem] max-[73.75rem]:grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1">
      <a href="#work" className="sr-only z-50 rounded-control bg-paper px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the work
      </a>
      <div className="sticky top-0 z-30 h-dvh max-[47.5rem]:static max-[47.5rem]:h-auto">
        <Rail views={links} current={view} onSelect={selectView} dataLines={dataLines} />
      </div>
      <div className="min-w-0">
        <div ref={barRef} className="sticky top-0 z-20 max-[47.5rem]:static">
          <KindCompanyBar />
        </div>
        <main id="work" ref={scrollRef} className="px-6 pt-5 pb-10 max-[73.75rem]:pb-[calc(max(var(--sheet-h,0px),2.5rem)+1.5rem)] max-[47.5rem]:px-4 max-[47.5rem]:pt-3">
          {view === "overview" && <Overview onOpen={selectView} />}
          {view === "financials" && <Financials />}
          {view === "comps" && <Comps />}
          {view === "precedents" && <Precedents />}
          {view === "dcf" && <Value />}
          {view === "lbo" && <Tool />}
          {view === "memo" && <Memo />}
        </main>
        <footer className="on-shell hidden bg-shell px-2 py-4 text-shell-ink max-[47.5rem]:block">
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
    <KindProvider key={data.company.identity.ticker} data={data} exportButton={KIND_VIEWS[data.kind].exportButton}>
      <Frame initialView={view} />
    </KindProvider>
  );
}
