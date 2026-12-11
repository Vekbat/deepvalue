import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createStore } from "zustand/vanilla";
import { ShellProvider, type SelectionSlice } from "@/components/shell/ShellContext";
import { Sheet, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";

const CSS = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");
/** The declarations of one rule in the stylesheet, by its exact selector. */
const rule = (selector: string): string => {
  const at = CSS.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  return CSS.slice(at, CSS.indexOf("}", at));
};

const store = createStore<SelectionSlice>((set) => ({ selected: null, select: (selected) => set({ selected }) }));
/** A Sheet as the server renders it, inside a workspace's shell. */
const render = (columns: SheetColumn[], rows: SheetRow[]): string =>
  renderToStaticMarkup(
    createElement(ShellProvider, { value: { store, recompute: null } }, createElement(Sheet, { id: "test", caption: "Test", columns, rows })),
  );

const LONG = "Vista Equity Partners and Evergreen Coast Capital";

describe("a text cell in a Sheet", () => {
  const html = render(
    [
      { key: "acquirer", label: "Acquirer", text: true },
      { key: "ev", label: "EV" },
    ],
    [
      {
        key: "deal",
        label: "Target",
        cells: [
          { value: null, kind: "number", text: LONG, source: { kind: "entry", note: "As entered." } },
          { value: 1_000, kind: "millions", source: { kind: "model", formula: "As modelled." } },
        ],
      },
    ],
  );

  it("is cut short with an ellipsis: its words run inline inside the clipped cell, not as one block clipped whole", () => {
    expect(rule('.cell[data-text="true"]')).toMatch(/text-overflow: ellipsis/);
    expect(rule('.cell[data-text="true"]')).toMatch(/white-space: nowrap/);
    expect(rule('.cell[data-text="true"] .cell-text')).toMatch(/display: inline;/);
  });

  it("keeps the whole text as the cell's title; a figure has none", () => {
    expect(html).toContain(`title="${LONG}"`);
    expect(html.match(/title="/g)).toHaveLength(1);
  });
});

describe("a Sheet's scroller as the server renders it", () => {
  it("holds its own horizontal overflow before it is measured, so a wide table never widens the page before hydration", () => {
    const columns: SheetColumn[] = Array.from({ length: 12 }, (_, i) => ({ key: `y${i}`, label: `FY${2015 + i}` }));
    const html = render(columns, [{ key: "revenue", label: "Revenue", cells: columns.map(() => ({ value: 1_000, kind: "millions", source: { kind: "model", formula: "As modelled." } })) }]);
    const scroller = /<div[^>]*class="sheet-scroll [^"]*"[^>]*>/.exec(html)![0];
    expect(scroller).toContain("overflow-x-auto");
    expect(scroller).not.toContain("overflow-x-visible");
    // Taken to scroll until measured: its header sticks to the scroller's top, not under the company bar.
    expect(scroller).toContain('data-scrolls="true"');
  });
});

describe("a control beside a row's label", () => {
  it("sits just after the label, on its first line, not pushed to the far edge of the label column", () => {
    const html = render(
      [{ key: "pe", label: "P / E" }],
      [
        {
          key: "peer",
          label: "A peer with a long name",
          labelExtra: createElement("button", { type: "button", "aria-label": "Remove" }, "x"),
          cells: [{ value: 20, kind: "multiple", source: { kind: "model", formula: "As modelled." } }],
        },
      ],
    );
    const holder = /<span class="([^"]*)"><span><span class="text">A peer with a long name/.exec(html);
    expect(holder?.[1]).toBe("flex items-start gap-1");
    expect(html).not.toContain("justify-between");
  });
});
