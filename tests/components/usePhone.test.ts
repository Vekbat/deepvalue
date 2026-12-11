import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PHONE, usePhone } from "@/components/hooks/usePhone";

function Probe() {
  return createElement("span", null, usePhone() ? "phone" : "wide");
}

describe("the shared phone hook", () => {
  it("is false on the server, so the server's page and the browser's first render agree", () => {
    expect(renderToStaticMarkup(createElement(Probe))).toBe("<span>wide</span>");
  });

  it("reads the phone layout's breakpoint, the one the Sheet and the stylesheet use", () => {
    expect(PHONE).toBe("(max-width: 47.5rem)");
  });
});
