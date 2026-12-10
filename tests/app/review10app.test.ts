import { describe, expect, it, vi } from "vitest";
import { dealsFromCsv, dealsToCsv, SAMPLE_DEALS } from "@/workspace/deals";
import { unzippedSize } from "@/data/documents/read";
import { extractDeal } from "@/ai/extractDeal";
import { readReportStatements } from "@/ai/extractStatements";
import { limitsFor } from "@/ai/allowance";
import { atStartingValues, createWorkspaceStore, resetInputs } from "@/workspace/store";

vi.mock("server-only", () => ({}));

/** Round ten's review of the app: the findings that were real, each held by a test. */
describe("a precedents CSV opened in a spreadsheet", () => {
  const hostile = { ...SAMPLE_DEALS[0]!, id: "x", sample: false, target: '=HYPERLINK("http://example.com","Acme")', acquirer: "+1+1", source: "@SUM(A1)" };

  it("carries formula-like text as text, behind an apostrophe", () => {
    const csv = dealsToCsv([hostile]);
    expect(csv).toContain(`"'=HYPERLINK(""http://example.com"",""Acme"")"`);
    expect(csv).toContain("'+1+1");
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).not.toMatch(/(^|,)"?[=+@]/m);
  });

  it("reads back to the same text", () => {
    const back = dealsFromCsv(dealsToCsv([hostile]), (index) => `d${index}`);
    expect(back.deals[0]).toMatchObject({ target: hostile.target, acquirer: hostile.acquirer, source: hostile.source });
  });

  it("leaves ordinary text and negative figures alone", () => {
    const csv = dealsToCsv([{ ...SAMPLE_DEALS[0]!, premium: -0.05 }]);
    expect(csv).toContain("Sample target A");
    expect(csv).toContain("-5");
    expect(csv).not.toContain("'-5");
  });
});

describe("a company address with a malformed escape", () => {
  it("is refused as not a ticker, not a server error", async () => {
    process.env.DATA_MODE = "demo";
    const { loadWorkspace } = await import("@/workspace/load");
    const result = await loadWorkspace("%E0%A4%A");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("invalid-ticker");
  });
});

describe("the AI allowance", () => {
  it("is on in any production build, not only on Vercel, unless turned off", () => {
    expect(limitsFor("report", { NODE_ENV: "production" })).not.toBeNull();
    expect(limitsFor("report", { NODE_ENV: "production", AI_LIMITS: "off" })).toBeNull();
    expect(limitsFor("report", {})).toBeNull();
  });

  it("is not charged for a deal text refused by its own checks", async () => {
    const charge = vi.fn(() => ({ ok: true as const }));
    const result = await extractDeal("too short", charge);
    expect(result.ok).toBe(false);
    expect(charge).not.toHaveBeenCalled();
  });

  it("is not charged, and Claude is not asked, when no part of a report is one the app reads", async () => {
    // One CSV part longer than the whole reading budget: nothing to send.
    const row = "Revenue,1,2,3\n";
    const bytes = new TextEncoder().encode(row.repeat(Math.ceil(450_000 / row.length)));
    const charge = vi.fn(() => ({ ok: true as const }));
    const result = await readReportStatements(bytes, "huge.csv", charge);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("invalid");
      expect(result.message).toContain("No part of this file");
    }
    expect(charge).not.toHaveBeenCalled();
  });
});

describe("a workbook's unzipped size", () => {
  it("is read from the zip directory before anything is unzipped", () => {
    // A zip of one stored entry, built by hand: local header, data, central directory, end record.
    const name = new TextEncoder().encode("a.txt");
    const data = new TextEncoder().encode("hello");
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, 3_000_000_000, true);
    cv.setUint16(28, name.length, true);
    central.set(name, 46);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, local.length, true);
    const zip = new Uint8Array([...local, ...central, ...end]);
    expect(unzippedSize(zip)).toBe(3_000_000_000);
    expect(unzippedSize(new TextEncoder().encode("not a zip"))).toBeNull();
  });
});

describe("Reset", () => {
  it("adds no step to undo, and is off, once every assumption is at its starting value", async () => {
    process.env.DATA_MODE = "demo";
    const { loadWorkspace } = await import("@/workspace/load");
    const loaded = await loadWorkspace("HCA");
    if (!loaded.ok) throw new Error(loaded.failure.message);
    const store = createWorkspaceStore(loaded.data.defaults);
    store.getState().edit((inputs) => ({ ...inputs, activeCase: inputs.activeCase === "base" ? "upside" : "base" }));
    store.getState().edit((inputs) => ({ ...inputs, dcf: { ...inputs.dcf, terminalGrowthRate: inputs.dcf.terminalGrowthRate + 0.005 } }));
    expect(atStartingValues(store.getState().inputs, store.getState().defaults)).toBe(false);
    store.getState().reset();
    const afterReset = store.getState().past.length;
    expect(atStartingValues(store.getState().inputs, store.getState().defaults)).toBe(true);
    store.getState().reset();
    expect(store.getState().past.length).toBe(afterReset);
    // The case in view is kept through a reset.
    expect(resetInputs(store.getState().inputs, store.getState().defaults).activeCase).toBe(store.getState().inputs.activeCase);
  });
});

describe("snapshot tracing", () => {
  it("lists the example companies among the featured snapshots", async () => {
    const { TEAR_SHEET_COMPANIES } = await import("@/components/landing/companies");
    const { HOME_SNAPSHOTS } = await import("../../next.config");
    expect(HOME_SNAPSHOTS.length).toBe(25);
    for (const ticker of TEAR_SHEET_COMPANIES) expect(HOME_SNAPSHOTS).toContain(`src/data/demo/${ticker}.json`);
  });

  it("adds the snapshot folder only to the routes that read it, never under a key every route matches", async () => {
    const config = (await import("../../next.config")).default;
    const keys = Object.keys(config.outputFileTracingIncludes ?? {});
    // Next matches each key as a substring of the route's name, so "/" (or "/*") would be every route's.
    expect(keys).not.toContain("/");
    expect(keys).not.toContain("/*");
    expect(keys).toContain("/company/[ticker]");
  });
});
