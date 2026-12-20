import { dec8, rowe } from "../../helpers/specialist";
import invesco from "@/data/demo/IVZ.json";
import franklin from "@/data/demo/BEN.json";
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
    const { shares: dilutedShares } = rowe(price);
    const capital = price * dilutedShares;
    expect(multiples.savedMultiples("TROW")).toMatchObject({ price, priceAsOf, dilutedShares });
    expect(figures.TROW).toEqual({
      ticker: "TROW", name: "T. Rowe Price", kind: "operating", price, priceAsOf,
      figures: {
        priceEarnings: Number((capital / incomeStatement.netIncome.value).toFixed(2)),
        priceToBook: Number((capital / balanceSheet.totalStockholdersEquity.value).toFixed(2)),
        dividendYield: Number((-cashFlowStatement.dividendsPaid.value / capital).toFixed(4)),
      },
    });
    // Invesco lost money over the twelve months: no P/E, said as null, not left out.
    const ivz = (price: number) => ({
      priceEarnings: null,
      priceToBook: Number((price * 439.528938 / (12629.9 - 2510.5)).toFixed(2)),
      dividendYield: Number((385.1 / (price * 439.528938)).toFixed(4)),
    });
    expect(ivz(dec8.prices.IVZ)).toEqual({ priceEarnings: null, priceToBook: 1.25, dividendYield: 0.0304 });
    expect(invesco.financials.ltm.incomeStatement.netIncome.value).toBeLessThan(0);
    expect(figures.IVZ!.figures).toEqual(ivz(invesco.quote.price));
  });

  it("keeps the December 8 TROW basis and date alongside the insurer", () => {
    expect(rowe(dec8.prices.TROW).shares).toBe(213331655.01519787);
    // A kind company's operating peer reads the peer figures (peerMultiples: a carried issuer's last good release, else its own).
    const saved = multiples.peerMultiples("TROW")!;
    const spy = vi.spyOn(multiples, "peerMultiples").mockReturnValueOnce({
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
    const pe = (price: number) => Number((price * (511.156481 + 15.326) / 1075.3).toFixed(2));
    expect(pe(dec8.prices.BEN)).toBe(16.42);
    expect(peers.BEN).toMatchObject({ kind: "operating", figures: { priceEarnings: pe(franklin.quote.price) } });
    expect(peers.PRU).toBe(PRU);
  });

  it("carries a price to book and dividend yield once the saved multiples are written with them", async () => {
    const trow = (await loadSnapshot("TROW"))!;
    // 213.3m shares at $101.33 against $11,370.5m of common equity; $1,141.0m of dividends paid over the twelve months.
    expect(bookAndYield(trow.financials, dec8.prices.TROW)).toEqual({ priceToBook: 1.9, dividendYield: 0.0528 });
    const { priceToBook, dividendYield } = rowe(trow.quote!.price);
    expect(bookAndYield(trow.financials, trow.quote!.price)).toEqual({ priceToBook, dividendYield });
    expect(bookAndYield(trow.financials, null)).toEqual({ priceToBook: null, dividendYield: null });
  });
});
