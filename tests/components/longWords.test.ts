import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";

const TAG = "pld:LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFour";
const WRAP = "[overflow-wrap:anywhere]";
/** The class list of the element that directly holds a piece of text, by tag name. */
const holderOf = (html: string, element: string, text: string): string => {
  const match = new RegExp(`<${element}[^>]*class="([^"]*)"[^>]*>(?:(?!<${element}[ >]).)*?${text}`, "s").exec(html);
  if (!match) throw new Error(`no <${element}> holds ${text}`);
  return match[1]!;
};

describe("long words in notices and exhibits", () => {
  it("wrap anywhere in a notice's text, so a tag name or accession number stays inside a phone's width", () => {
    // eslint-disable-next-line react/no-children-prop -- a .test.ts file: no JSX, and the props type requires children
    const html = renderToStaticMarkup(createElement(Notice, { tone: "warning", children: `Read from ${TAG} in 0001193125-26-436160.` }));
    expect(holderOf(html, "div", "Read from")).toContain(WRAP);
  });

  it("wrap anywhere in an exhibit's title, description, notes and source, but not in its evidence (tables never break a figure)", () => {
    const html = renderToStaticMarkup(
      // eslint-disable-next-line react/no-children-prop -- as above
      createElement(Exhibit, {
        title: "Title",
        description: "Description",
        source: `Source: ${TAG}`,
        notes: [{ mark: "1", text: `Note on ${TAG}` }],
        children: createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement("td", null, "1,234.5")))),
      }),
    );
    expect(holderOf(html, "div", "<h2")).toContain(WRAP);
    expect(holderOf(html, "footer", "Note on")).toContain(WRAP);
    expect(holderOf(html, "section", "<header")).not.toContain(WRAP);
  });
});
