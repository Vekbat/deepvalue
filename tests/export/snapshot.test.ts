import { expect, it, vi } from "vitest";
import { ExportButton } from "@/components/shell/ExportButton";

const state = vi.hoisted(() => {
  const defaults = { method: "growth" };
  return { defaults, inputs: defaults, build: vi.fn() };
});

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: (initial: string) => [initial, vi.fn()],
}));
vi.mock("@/components/workspace/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    defaults: state.defaults,
    results: { method: state.inputs.method },
    sources: { demoFinancials: true, demoPrices: true },
    comps: { peers: [] },
    store: { getState: () => state },
  }),
  useWorkspaceState: (select: (s: typeof state) => unknown) => select(state),
}));
vi.mock("@/export/build", () => ({ buildWorkbook: state.build, workbookFileName: () => "test.xlsx" }));
vi.mock("@/export/excel", () => ({ writeWorkbook: () => new ArrayBuffer(0) }));

it("exports one rendered valuation even if the model changes while imports are loading", async () => {
  const click = vi.fn();
  vi.stubGlobal("document", { createElement: () => ({ click, remove: vi.fn() }), body: { append: vi.fn() } });
  try {
    const button = ExportButton();
    const download = button.props.onClick();
    state.inputs = { method: "exit multiple" };
    await download;
    expect(state.build).toHaveBeenCalledWith(expect.objectContaining({
      inputs: { method: "growth" }, results: { method: "growth" },
    }));
    expect(click).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
