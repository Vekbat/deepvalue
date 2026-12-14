import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { loadWorkspace } from "@/workspace/load";
import { resolveDataSources } from "@/data/sources";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { DcfTab } from "@/components/tabs/DcfTab";
import { useFootballField } from "@/components/tabs/useFootballField";

vi.mock("server-only", () => ({}));
const source = resolveDataSources({ DATA_MODE: "demo" });
function render(data: WorkspaceData, children: React.ReactNode) {
  const props = { data, children };
  return renderToStaticMarkup(createElement(WorkspaceProvider, props));
}

function Field() {
  const { field } = useFootballField();
  return createElement("span", null, field.ranges.map(r => r.method).join(","));
}

it.each([
  ["BA", "0001193125-26-491269"], ["GDDY", "0001609711-26-000141"],
  ["STE", "0001193125-26-492126"], ["COST", "0000909832-26-000181"],
  ["APTV", "0001521332-26-000075"], ["FDX", "0001048911-26-000131"],
  ["HON", "0000773840-26-000143"], ["IFF", "0000051253-26-000041"],
  ["SPGI", "0000064040-26-000058"], ["MRNA", "0001682852-26-000197"],
  ["TSLA", "0001628280-26-066775"],
])("keeps %s diagnostics off Overview and cites the filing", async (ticker, accession) => {
  const loaded = await loadWorkspace(ticker, source);
  if (!loaded.ok) throw Error(ticker);
  const { data } = loaded;
  if (data.quote?.asOf !== "2026-12-11") return;
  const overview = render(data, createElement(OverviewTab, { onOpen: vi.fn() }));
  expect(overview).toContain("Valuation withheld");
  expect(overview).toContain(accession);
  expect(overview).toContain("Open diagnostic DCF");
  expect(overview).not.toMatch(/overview-(methods|relative|implied)|Value per share by method|Valuation ranges/);
  expect(render(data, createElement(Field))).not.toMatch(/dcf|lbo|comps|precedents/);
  const diagnostic = render(data, createElement(DcfTab));
  expect(diagnostic).toContain("Valuation withheld · diagnostic cash flows only");
  expect(diagnostic).toContain(accession);
  expect(diagnostic).toContain("dcf-summary/perShare/base");
});

it("retains the live HCA methods and value", async () => {
  const loaded = await loadWorkspace("HCA", source);
  if (!loaded.ok) throw Error("HCA");
  const html = render(loaded.data, createElement(OverviewTab, { onOpen: vi.fn() }));
  expect(html).toContain("overview-methods/dcfPerShare/base");
  expect(html).not.toContain("Open diagnostic DCF");
});
