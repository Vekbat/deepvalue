// The memo API refuses a held issuer under every symbol it is listed by, not only the one its workspace is saved under:
// News Corp is held as NWSA, and a request for NWS must not reach the writer. Register: tests/fixtures/registers/
// eleven.json (GOOGL, FOXA, NWSA and BRK-B among those held; every value and accession a fixture).
import { describe, expect, it, vi } from "vitest";
import { POST as write } from "@/app/api/ai/memo/route";
import manifest from "@/data/universe/manifest.json";
import { filingHold } from "@/data/universe/filingHolds";
import { workspaceSymbol } from "@/data/universe/symbols";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("../fixtures/registers/eleven.json")).default }));
const writeMemo = vi.hoisted(() => vi.fn(async () => ({ ok: true, value: { fromCache: true, memo: { headline: "Example" } } })));
vi.mock("@/ai/writeMemo", () => ({ writeMemo }));

const post = (ticker: string) => write(new Request("https://example.com", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ company: "Example", ticker, asOf: "2026-12-11", facts: ["2024", "2025", "2026"].map(year => ({ label: "Margin " + year, value: "20%" })) }),
}));

type Listing = { ticker: string; otherClasses?: string[]; securityIds?: Record<string, string> };
// Every other symbol the manifest lists for a covered company, and each hyphenated class written with a dot.
const aliases = (manifest.entries as unknown as Listing[]).flatMap(({ ticker, otherClasses = [], securityIds = {} }) => [
  ...[...otherClasses, ...Object.keys(securityIds)].filter(symbol => symbol !== ticker).map(symbol => [symbol, ticker]),
  ...(ticker.includes("-") ? [[ticker.replaceAll("-", "."), ticker]] : []),
]);

describe("a memo for a held issuer under another of its symbols", () => {
  it("resolves every listed class and spelling to the covered company", () => {
    expect(Object.fromEntries(aliases)).toEqual({ "BF.B": "BF-B", "BRK.B": "BRK-B", FOX: "FOXA", GOOG: "GOOGL", NWS: "NWSA" });
    for (const [alias, ticker] of aliases) expect(workspaceSymbol(alias), alias).toBe(ticker);
    expect(workspaceSymbol(" nws ")).toBe("NWSA");
    expect(workspaceSymbol("MSFT")).toBe("MSFT");
  });

  it("is refused for each alias of a held issuer and never reaches the writer", async () => {
    const held = aliases.filter(([, ticker]) => filingHold(ticker));
    expect(held.map(([alias]) => alias).sort()).toEqual(expect.arrayContaining(["BRK.B", "FOX", "GOOG", "NWS"]));
    for (const [alias] of held) {
      const response = await post(alias);
      expect(response.status, alias).toBe(409);
      expect(await response.json(), alias).toMatchObject({ kind: "withheld" });
    }
    expect(writeMemo).not.toHaveBeenCalled();
    for (const ticker of ["MSFT", "V"]) expect((await post(ticker)).status, ticker).toBe(200);
    expect(writeMemo).toHaveBeenCalledTimes(2);
  });
});
