"use client";

import { Notice } from "@/components/ui/Notice";
import type { KindViews } from "../kinds";

/** A view a kind has not built yet. Never shown to a reader: a kind opens only once it is built. */
export function NotBuilt({ what }: { what: string }) {
  return (
    <div className="max-w-[68ch]">
      <h2 className="text-head font-semibold">{what}</h2>
      <div className="mt-3">
        <Notice>This view is not built yet for this kind of company.</Notice>
      </div>
    </div>
  );
}

/** Every view as not built: a kind's starting point. */
export function notBuiltViews(kind: string): KindViews {
  const view = (what: string) => {
    const View = () => <NotBuilt what={`${what} (${kind})`} />;
    View.displayName = `NotBuilt${what.replace(/\W/g, "")}`;
    return View;
  };
  return {
    overview: view("Overview"),
    financials: view("Financials"),
    comps: view("Comps"),
    precedents: view("Precedents"),
    dcf: view("Value"),
    lbo: view("Tool"),
    memo: view("Memo"),
    headlineFigure: {},
    exportButton: null,
  };
}
