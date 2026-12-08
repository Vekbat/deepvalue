"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CompanyBar } from "@/components/shell/CompanyBar";
import { Rail, ShellFoot, type ViewLink } from "@/components/shell/Rail";
import { Leader, SourcesDock, SourcesPanel } from "@/components/shell/SourcesPanel";
import { CompsTab } from "@/components/tabs/CompsTab";
import { DcfTab } from "@/components/tabs/DcfTab";
import { FinancialsTab } from "@/components/tabs/FinancialsTab";
import { LboTab } from "@/components/tabs/LboTab";
import { MemoTab } from "@/components/tabs/MemoTab";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { PrecedentsTab } from "@/components/tabs/PrecedentsTab";
import { Notice, TextButton } from "@/components/ui/Notice";
import { WorkspaceProvider, useWorkspace, useWorkspaceState, type WorkspaceData } from "./WorkspaceProvider";

const VIEWS: ViewLink[] = [
  { id: "overview", label: "Overview" },
  { id: "financials", label: "Financials" },
  { id: "comps", label: "Comps" },
  { id: "precedents", label: "Precedents" },
  { id: "dcf", label: "DCF" },
  { id: "lbo", label: "LBO" },
  { id: "memo", label: "Memo" },
];

/** The figure each view opens on: its headline, selected so its source is on screen from the start. */
const HEADLINE_FIGURE: Record<string, string> = {
  overview: "overview-methods/dcfPerShare/base",
  financials: "income-annual/revenue/",
  comps: "comps-implied/evEbitda-perShare/mid",
  precedents: "precedents-implied/evEbitda-perShare/mid",
  dcf: "dcf-summary/perShare/base",
  lbo: "lbo-summary/irr/base",
  // The memo's first traced figure, in its headline. A view with no memo yet has none, and opens with nothing selected.
  memo: "memo/title/",
};

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function viewFromLocation(): string {
  const requested = new URLSearchParams(window.location.search).get("view");
  return VIEWS.some((view) => view.id === requested) ? requested! : VIEWS[0]!.id;
}

function Frame({ initialView }: { initialView: string }) {
  const { company, quote, sources, store } = useWorkspace();
  const hasSelection = useWorkspaceState((state) => state.selected !== null);
  const [view, setView] = useState(initialView);
  const scrollRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Table headers stick under the company bar, whose height changes with the width (one row or two, or none on a phone).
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
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // The view lives in the address, so a view can be linked to and Back works,
  // but changing it never reloads the company.
  const selectView = useCallback((id: string) => {
    setView(id);
    const url = new URL(window.location.href);
    url.searchParams.set("view", id);
    window.history.pushState(null, "", url);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = (): void => setView(viewFromLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Where there is room for the sources panel, each view opens with its headline figure selected,
  // so the line from a number to its source is drawn before anything is clicked.
  // A view whose rows arrive a moment later (Comps waits on its peers) is tried again for up to three seconds.
  useEffect(() => {
    if (!window.matchMedia("(min-width: 1181px)").matches) return;
    let frame = 0;
    let tries = 0;
    const attempt = (): void => {
      const current = store.getState().selected;
      if (current && document.querySelector(`[data-cell-id="${CSS.escape(current.id)}"]`)) return;
      const candidates = document.querySelectorAll<HTMLButtonElement>(`[data-cell-id^="${HEADLINE_FIGURE[view] ?? ""}"]`);
      // Tables put their headline figure last in the selector's matches; the memo's headline reads left to right.
      const headline = HEADLINE_FIGURE[view] ? (view === "memo" ? candidates[0] : candidates[candidates.length - 1]) : undefined;
      if (headline) {
        headline.click();
        return;
      }
      if (HEADLINE_FIGURE[view] && view !== "memo" && tries < 20) {
        tries += 1;
        frame = window.setTimeout(attempt, 150);
        return;
      }
      if (current) store.getState().select(null);
    };
    frame = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(frame);
  }, [view, store]);

  // A figure that an edit has taken off the page is no longer selected: the panel never describes a number that is not there.
  const inputs = useWorkspaceState((state) => state.inputs);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const current = store.getState().selected;
      if (current && !document.querySelector(`[data-cell-id="${CSS.escape(current.id)}"]`)) store.getState().select(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [inputs, view, store]);

  const retrieved = dateFormat.format(new Date(company.source.retrievedAt));
  const dataLines = [
    sources.demoFinancials ? `Statements: saved data from SEC EDGAR, ${retrieved}` : `Statements: SEC EDGAR, live`,
    quote ? (quote.manual ? "Price: entered by hand" : `Price: ${quote.source}${sources.demoPrices ? ", saved" : ""}`) : "Price: none available",
  ];

  return (
    // The page itself scrolls. The rail, the company bar and the sources panel stay in view beside it.
    <div ref={rootRef} className="relative grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)_18.75rem] max-[1180px]:grid-cols-[14.5rem_minmax(0,1fr)] max-[760px]:grid-cols-1">
      <div className="sticky top-0 z-30 h-dvh max-[760px]:static max-[760px]:h-auto">
        <Rail views={VIEWS} current={view} onSelect={selectView} dataLines={dataLines} />
      </div>

      <div className="min-w-0">
        <div ref={barRef} className="sticky top-0 z-20 max-[760px]:static">
          <CompanyBar />
        </div>
        <main ref={scrollRef} className="px-6 pt-5 pb-10 max-[1180px]:pb-16 max-[760px]:px-4 max-[760px]:pt-3">
          <RestoredNote />
          {view === "overview" && <OverviewTab onOpen={selectView} />}
          {view === "financials" && <FinancialsTab />}
          {view === "comps" && <CompsTab />}
          {view === "precedents" && <PrecedentsTab />}
          {view === "dcf" && <DcfTab />}
          {view === "lbo" && <LboTab />}
          {view === "memo" && <MemoTab />}
        </main>
        {/* On a phone the rail's foot moves to the foot of the page. */}
        <footer className="on-shell hidden bg-shell px-2 py-4 text-shell-ink max-[760px]:block">
          <ShellFoot dataLines={dataLines} />
        </footer>
      </div>

      {/* Beside the work area when there is room; otherwise a sheet that rises when a figure is selected. */}
      <div
        data-open={hasSelection || undefined}
        className={`sources-sheet sticky top-0 h-dvh max-[1180px]:fixed max-[1180px]:inset-x-0 max-[1180px]:top-auto max-[1180px]:bottom-0 max-[1180px]:z-40 max-[1180px]:h-auto max-[1180px]:max-h-[46dvh] max-[1180px]:border-t max-[1180px]:border-rule-strong max-[1180px]:shadow-[0_-12px_32px_-12px_oklch(0.2_0.05_14/0.4)] ${
          hasSelection ? "" : "max-[1180px]:hidden"
        }`}
      >
        <SourcesPanel />
      </div>

      {!hasSelection && <SourcesDock headline={HEADLINE_FIGURE[view] ?? null} />}
      <Leader scrollContainer={scrollRef} view={view} />
    </div>
  );
}

const restoredFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Says that work from an earlier visit is back, and offers to start again. Gone once the analyst carries on. */
function RestoredNote() {
  const { restoredAt, startAgain, company } = useWorkspace();
  if (!restoredAt) return null;
  return (
    <div className="mb-4 max-w-[68ch]">
      <Notice action={<TextButton onClick={startAgain}>Start again</TextButton>}>
        Your work on {company.identity.name} is as you left it on {restoredFormat.format(new Date(restoredAt))}: assumptions, peers, deals and any
        memo. It is kept in this browser only. Undo takes the assumptions back to where the page opens.
      </Notice>
    </div>
  );
}

export function Workspace({ data, initialView }: { data: WorkspaceData; initialView: string }) {
  const view = VIEWS.some((entry) => entry.id === initialView) ? initialView : VIEWS[0]!.id;
  return (
    // A new company gets a new store: nothing carries over from the last one.
    <WorkspaceProvider key={data.company.identity.ticker} data={data} persist>
      <Frame initialView={view} />
    </WorkspaceProvider>
  );
}
