"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CompanyBar } from "@/components/shell/CompanyBar";
import { Rail, type ViewLink } from "@/components/shell/Rail";
import { Leader, SourcesPanel } from "@/components/shell/SourcesPanel";
import { DcfTab } from "@/components/tabs/DcfTab";
import { FinancialsTab } from "@/components/tabs/FinancialsTab";
import { LboTab } from "@/components/tabs/LboTab";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { WorkspaceProvider, useWorkspace, useWorkspaceState, type WorkspaceData } from "./WorkspaceProvider";

const VIEWS: ViewLink[] = [
  { id: "overview", label: "Overview" },
  { id: "financials", label: "Financials" },
  { id: "dcf", label: "DCF" },
  { id: "lbo", label: "LBO" },
];

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function viewFromLocation(): string {
  const requested = new URLSearchParams(window.location.search).get("view");
  return VIEWS.some((view) => view.id === requested) ? requested! : VIEWS[0]!.id;
}

function Frame({ initialView }: { initialView: string }) {
  const { company, quote, sources } = useWorkspace();
  const hasSelection = useWorkspaceState((state) => state.selected !== null);
  const [view, setView] = useState(initialView);
  const scrollRef = useRef<HTMLElement>(null);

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

  const retrieved = dateFormat.format(new Date(company.source.retrievedAt));
  const dataLines = [
    sources.demoFinancials ? `Statements: saved data from SEC EDGAR, ${retrieved}` : `Statements: SEC EDGAR, live`,
    quote ? `Price: ${quote.source}${sources.demoPrices ? ", saved" : ""}` : "Price: none available",
  ];

  return (
    // The page itself scrolls. The rail, the company bar and the sources panel stay in view beside it.
    <div className="grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)_18.75rem] max-[1180px]:grid-cols-[14.5rem_minmax(0,1fr)] max-[760px]:grid-cols-1">
      <div className="sticky top-0 z-30 h-dvh max-[760px]:static max-[760px]:h-auto">
        <Rail views={VIEWS} current={view} onSelect={selectView} dataLines={dataLines} />
      </div>

      <div className="min-w-0">
        <div className="sticky top-0 z-20 max-[760px]:static">
          <CompanyBar />
        </div>
        <main ref={scrollRef} className="px-6 pt-5 pb-10 max-[760px]:px-4 max-[760px]:pt-3">
          {view === "overview" && <OverviewTab onOpen={selectView} />}
          {view === "financials" && <FinancialsTab />}
          {view === "dcf" && <DcfTab />}
          {view === "lbo" && <LboTab />}
        </main>
      </div>

      {/* Beside the work area when there is room; otherwise a sheet that rises when a figure is selected. */}
      <div
        className={`sticky top-0 h-dvh max-[1180px]:fixed max-[1180px]:inset-x-0 max-[1180px]:top-auto max-[1180px]:bottom-0 max-[1180px]:z-40 max-[1180px]:h-auto max-[1180px]:max-h-[46dvh] max-[1180px]:border-t max-[1180px]:border-rule-strong max-[1180px]:shadow-[0_-12px_32px_-12px_oklch(0.2_0.05_14/0.4)] ${
          hasSelection ? "" : "max-[1180px]:hidden"
        }`}
      >
        <SourcesPanel />
      </div>

      <Leader scrollContainer={scrollRef} />
    </div>
  );
}

export function Workspace({ data, initialView }: { data: WorkspaceData; initialView: string }) {
  const view = VIEWS.some((entry) => entry.id === initialView) ? initialView : VIEWS[0]!.id;
  return (
    // A new company gets a new store: nothing carries over from the last one.
    <WorkspaceProvider key={data.company.identity.ticker} data={data}>
      <Frame initialView={view} />
    </WorkspaceProvider>
  );
}
