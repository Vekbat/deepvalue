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
          { value: 1_000, kind: "millions", source: { kind: "model" } },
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
