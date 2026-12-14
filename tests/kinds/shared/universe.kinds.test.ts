import { beforeAll, describe, expect, it, vi } from "vitest";
import { UNIVERSE } from "@/data/universe";
import { companyKind } from "@/data/kinds";
import { KIND_SPECS } from "@/workspace/kinds";
import type { MemberWalk } from "../../data/universeWalk";

vi.mock("server-only", () => ({}));

/** Each kind's members, walked on saved data: every bank, insurer, REIT and sum-of-the-parts member has a value of its own. */

let walk: MemberWalk[] = [];

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Network access attempted while reading saved data.");
  });
  const { walkUniverse } = await import("../../data/universeWalk");
  walk = await walkUniverse();
}, 120_000);

const KINDS = ["bank", "insurer", "reit", "parts"] as const;

describe("every member of a kind other than operating", () => {
  for (const kind of KINDS) {
    it(`gives each ${kind} a positive value or explicitly withholds an incomplete sum`, () => {
      const members = walk.filter((member) => member.kind === kind);
      expect(members.length, `${kind} members`).toBe(UNIVERSE.entries.filter((entry) => companyKind(entry) === kind).length);
      expect(KIND_SPECS[kind].kind).toBe(kind);
      const bad = members.flatMap((member) => {
        const perShare = member.headline?.perShare;
        if (kind === "parts" && member.entry.ticker === "KKR") {
          expect(perShare).toBeNull();
          expect(member.headline?.reason).toContain("Global Atlantic");
          return [];
        }
        return typeof perShare === "number" && Number.isFinite(perShare) && perShare > 0 ? [] : [`${member.entry.ticker}: headline ${String(perShare)} (${member.error ?? member.headline?.reason ?? "no reason"})`];
      });
      expect(bad).toEqual([]);
    });
  }

  it("never values one on the operating DCF", () => {
    const wrong = walk.filter((member) => member.kind !== "operating" && member.headline?.method === "DCF").map((member) => member.entry.ticker);
    expect(wrong).toEqual([]);
  });
});

describe("every operating member", () => {
  it("provides a DCF or explains the alternative method or explicit withholding", () => {
    const bad = walk
      .filter((member) => member.kind === "operating" && member.headline)
      .flatMap((member) => {
        const { method, perShare, reason } = member.headline!;
        if (method === "Withheld") return perShare === null && reason?.trim() ? [] : [member.entry.ticker+": invalid withheld headline"];
        if (method === "DCF") return perShare !== null ? [] : [`${member.entry.ticker}: DCF leads with no value`];
        return method === "Comparables" && reason ? [] : [`${member.entry.ticker}: comparables lead with no reason`];
      });
    expect(bad).toEqual([]);
  });

  it("leads with the comparables for every utility, managed care and captive finance member the manifest puts on a different lens", () => {
    const lens = walk.filter((member) => member.entry.state === "covered-different-lens").map((member) => `${member.entry.ticker}:${member.headline?.method}`);
    expect(lens.filter((item) => !item.endsWith(":Comparables"))).toEqual([]);
  });
});
