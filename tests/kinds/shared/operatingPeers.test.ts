import trowSaved from "@/data/demo/TROW.json";
import * as multiples from "@/data/reference/peerMultiples";
import { describe, expect, it, vi } from "vitest";
import type { DataSourceInfo } from "@/components/workspace/WorkspaceProvider";
import type { CompanyFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { bookAndYield } from "../../../scripts/universe/peer-multiples";

// The loader is server-only; here it runs on saved data with no network.
vi.mock("server-only", () => ({}));

// An insurer's saved figures, as the insurer kind writes them (kind-peer-figures.json holds none on this branch).
const PRU: KindPeerFigures = { ticker: "PRU", name: "Prudential Financial", kind: "insurer", price: 105, priceAsOf: "2026-12-08", figures: { priceToBook: 1.1, priceEarnings: 9.4 } };
vi.mock("@/data/reference/kindPeerFigures", () => ({
  kindPeerFigures: (tickers: readonly string[]) => (tickers.some((t) => t.toUpperCase() === "PRU") ? { PRU } : {}),
  kindCompanies: () => [],
}));
// Ameriprise's peers as the insurer branch reviews them: three asset managers (operating companies) and an insurer.
vi.mock("@/workspace/peers", async (original) => ({
  ...(await original<typeof import("@/workspace/peers")>()),
  startingPeers: (ticker: string) => ({ group: null, tickers: ticker === "AMP" ? ["TROW", "BEN", "IVZ", "PRU"] : [] }),
}));
vi.mock("@/workspace/kinds/index", () => ({ specFor: () => ({ defaults: () => ({ settings: {}, notes: [] }) }) }));

const { assembleKindWorkspace, operatingPeerFigures } = await import("@/workspace/kinds/load");

describe("an operating company among a kind company's peers", () => {
  it("brings its P/E, P/B and yield from the saved operating multiples, marked operating; a peer with kind figures keeps them", () => {
    const figures = operatingPeerFigures(["trow", "IVZ", "PRU", "NOT-SAVED"]);
    expect(Object.keys(figures)).toEqual(["TROW", "IVZ"]);
    const { price, asOf: priceAsOf } = trowSaved.quote;
    const { balanceSheet, cashFlowStatement, incomeStatement } = trowSaved.financials.ltm;
    const capital = price * 213331655.01519787;
    expect(multiples.savedMultiples("TROW")).toMatchObject({ price, priceAsOf, dilutedShares: 213331655.01519787 });
    expect(figures.TROW).toEqual({
      ticker: "TROW", name: "T. Rowe Price", kind: "operating", price, priceAsOf,
      figures: {
        priceEarnings: Number((capital / incomeStatement.netIncome.value).toFixed(2)),
        priceToBook: Number((capital / balanceSheet.totalStockholdersEquity.value).toFixed(2)),
        dividendYield: Number((-cashFlowStatement.dividendsPaid.value / capital).toFixed(4)),
      },
    });
    // Invesco lost money over the twelve months: no P/E, said as null, not left out.
    expect(figures.IVZ!.figures).toEqual({ priceEarnings: null, priceToBook: 1.25, dividendYield: 0.0304 });
  });

  it("keeps the December 8 TROW basis and date alongside the insurer", () => {
    const saved = multiples.savedMultiples("TROW")!;
    const spy = vi.spyOn(multiples, "savedMultiples").mockReturnValueOnce({
      ...saved, price: 101.33, priceAsOf: "2026-12-08",
      multiples: { ...saved.multiples, priceEarnings: 9.88, priceToBook: 1.9, dividendYield: 0.0528 },
    });
    try {
      expect(operatingPeerFigures(["TROW", "PRU"]).TROW).toEqual({
        ticker: "TROW", name: "T. Rowe Price", kind: "operating", price: 101.33, priceAsOf: "2026-12-08",
        figures: { priceEarnings: 9.88, priceToBook: 1.9, dividendYield: 0.0528 },
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("reaches the insurer's comparables beside its insurer peers, one source per figure", async () => {
    const company = { identity: { ticker: "AMP", cik: "0000820027", name: "Ameriprise Financial", sic: "6282" } } as unknown as CompanyFinancials;
    const data = await assembleKindWorkspace("insurer", company, null, { demoFinancials: true } as unknown as DataSourceInfo);
    const peers = data.context.reference.peerFigures;
    expect(Object.keys(peers).sort()).toEqual(["BEN", "IVZ", "PRU", "TROW"]);
    expect(peers.BEN).toMatchObject({ kind: "operating", figures: { priceEarnings: 16.42 } });
    expect(peers.PRU).toBe(PRU);
  });

  it("carries a price to book and dividend yield once the saved multiples are written with them", async () => {
    const trow = (await loadSnapshot("TROW"))!;
    // 213.3m shares at $101.33 against $11,370.5m of common equity; $1,141.0m of dividends paid over the twelve months.
    expect(bookAndYield(trow.financials, trow.quote!.price)).toEqual({ priceToBook: 1.9, dividendYield: 0.0528 });
    expect(bookAndYield(trow.financials, null)).toEqual({ priceToBook: null, dividendYield: null });
  });
});
