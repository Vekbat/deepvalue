import { blackRockClaims, dec8, rowe } from "../../helpers/specialist";
import trow from "@/data/demo/TROW.json";
import blackrock from "@/data/demo/BLK.json";
import * as multiples from "@/data/reference/peerMultiples";
import { describe, expect, it, vi } from "vitest";
import type { DataSourceInfo } from "@/components/workspace/WorkspaceProvider";
import type { CompanyFinancials } from "@/data/model";
import type { KindPeerFigures } from "@/workspace/kinds/types";

// The loader is server-only; here it runs on saved data with no network.
vi.mock("server-only", () => ({}));

// The life insurers' saved figures as the insurer kind writes them (kind-peer-figures.json holds none on this branch).
const AFL: KindPeerFigures = {
  ticker: "AFL",
  name: "Aflac",
  kind: "insurer",
  price: 110,
  priceAsOf: "2026-12-08",
  figures: { priceToBook: 2.11, priceToBookExAoci: 2.3, roe: 0.12 },
};
vi.mock("@/data/reference/kindPeerFigures", () => ({
  kindPeerFigures: (tickers: readonly string[]) => (tickers.includes("AFL") ? { AFL } : {}),
  kindCompanies: () => [],
}));

// A spec that names benchmark companies, and one that names none.
const specs = vi.hoisted(() => ({ benchmarkTickers: undefined as string[] | undefined }));
vi.mock("@/workspace/kinds/index", () => ({
  specFor: () => ({ benchmarkTickers: specs.benchmarkTickers, defaults: () => ({ settings: {}, notes: [] }) }),
}));

const { assembleKindWorkspace, benchmarkFigures } = await import("@/workspace/kinds/load");

describe("the benchmark companies' saved figures", () => {
  it("gives each one's EV/EBITDA from the saved peer multiples and its kind figures from the kind file, with their dates", () => {
    const figures = benchmarkFigures(["BLK", "afl", "NOT-SAVED"]);
    expect(Object.keys(figures)).toEqual(["BLK", "AFL"]);
    const { price, asOf: priceAsOf } = blackrock.quote;
    const ebitda = blackrock.financials.ltm.incomeStatement.ebitda.value;
    const claims = blackRockClaims(price);
    expect(multiples.savedMultiples("BLK")!.netDebtAndOtherClaims).toBeCloseTo(claims, 4);
    const multiple = (price * 154606029 + claims) / ebitda;
    expect(multiples.savedMultiples("BLK")).toMatchObject({ price, priceAsOf, dilutedShares: 154606029, ebitda });
    expect(figures.BLK).toEqual({
      ticker: "BLK", figures: { evEbitda: Number(multiple.toFixed(2)) }, priceAsOf,
      from: { evEbitda: { file: "peer-multiples.json", priceAsOf } },
    });
    // Aflac has no saved operating multiples: its kind figures alone, P/B ex-AOCI among them.
    expect(figures.AFL!.figures.priceToBookExAoci).toBe(2.3);
    expect(figures.AFL!.priceAsOf).toBe("2026-12-08");
    expect(figures.AFL!.from.priceToBookExAoci).toEqual({ file: "kind-peer-figures.json", priceAsOf: "2026-12-08" });
    expect(figures.AFL!.figures.evEbitda).toBeUndefined();
  });

  it("keeps the December 8 BlackRock multiple's own provenance", () => {
    expect(blackRockClaims(dec8.prices.BLK)).toBeCloseTo(5746333333.333334, 4);
    expect(rowe(dec8.prices.TROW).evEbitda).toBe(5.82);
    // A benchmark reads the peer figures (peerMultiples: a carried issuer's last good release, else its own).
    const saved = multiples.peerMultiples("BLK")!;
    const spy = vi.spyOn(multiples, "peerMultiples").mockReturnValueOnce({
      ...saved, price: 1135.08, priceAsOf: "2026-12-08",
      multiples: { ...saved.multiples, evEbitda: 16.81 },
    });
    try {
      expect(benchmarkFigures(["BLK"]).BLK).toEqual({
        ticker: "BLK", figures: { evEbitda: 16.81 }, priceAsOf: "2026-12-08",
        from: { evEbitda: { file: "peer-multiples.json", priceAsOf: "2026-12-08" } },
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("are handed to a kind whose spec names benchmark companies, and to no other", async () => {
    const company = { identity: { ticker: "BX", cik: "0001393818", name: "Blackstone", sic: "6282" } } as unknown as CompanyFinancials;
    const sources = { demoFinancials: true } as unknown as DataSourceInfo;
    specs.benchmarkTickers = ["BLK", "TROW", "AFL"];
    const parts = await assembleKindWorkspace("parts", company, null, sources);
    expect(Object.keys(parts.context.reference.benchmarks ?? {})).toEqual(["BLK", "TROW", "AFL"]);
    expect(parts.context.reference.benchmarks!.TROW!.figures.evEbitda).toBe(rowe(trow.quote.price).evEbitda);
    specs.benchmarkTickers = undefined;
    const other = await assembleKindWorkspace("bank", company, null, sources);
    expect(other.context.reference).not.toHaveProperty("benchmarks");
  });
});
