import { beforeAll, describe, expect, it, vi } from "vitest";
import { BUILT_KINDS } from "@/data/kinds";
import { UNIVERSE } from "@/data/universe";
import { recordedTerminalLead } from "@/workspace/lens";
import type { MemberWalk } from "./universeWalk";

vi.mock("server-only", () => ({}));

/**
 * The manifest-driven suite: every one of the 500 members of src/data/universe/companies.json is walked through the
 * real loader and its kind's spec, and each check names the tickers that fail it. The walk runs once and is shared.
 */

const OPEN_STATES = ["covered", "covered-with-review", "covered-different-lens", "covered-with-notes"];
let walk: MemberWalk[] = [];

/** The tickers of the members a predicate flags, with the detail, so a failure names them. */
const failing = (flag: (member: MemberWalk) => string | null): string[] =>
  walk.flatMap((member) => {
    const detail = flag(member);
    return detail === null ? [] : [`${member.entry.ticker}: ${detail}`];
  });

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Network access attempted while reading saved data.");
  });
  const { walkUniverse } = await import("./universeWalk");
  walk = await walkUniverse();
}, 120_000);

describe("the universe manifest", () => {
  it("lists 500 members, each once", () => {
    expect(UNIVERSE.entries).toHaveLength(500);
    expect(new Set(UNIVERSE.entries.map((entry) => entry.ticker)).size).toBe(500);
    expect(walk).toHaveLength(500);
  });

  it("puts every member in a covered state, never pending or not-covered", () => {
    expect(failing((m) => (OPEN_STATES.includes(m.entry.state) ? null : `state is ${m.entry.state}${m.entry.reason ? ` (${m.entry.reason})` : ""}`))).toEqual([]);
  });

  it("gives every member a built kind whose spec loads", () => {
    expect(failing((m) => (BUILT_KINDS.includes(m.kind) ? null : `kind ${m.kind} is not built`))).toEqual([]);
    expect(failing((m) => (m.specBuilt ? null : `the ${m.kind} spec is missing or not built`))).toEqual([]);
  });

  it("agrees between the manifest's kind and the kind the snapshot was saved as", async () => {
    const { loadSnapshot } = await import("@/data/providers/demo");
    const wrong: string[] = [];
    for (const member of walk) {
      const saved = (await loadSnapshot(member.entry.ticker)).financials.kind ?? "operating";
      if (saved !== member.kind) wrong.push(`${member.entry.ticker}: manifest says ${member.kind}, snapshot says ${saved}`);
    }
    expect(wrong).toEqual([]);
  });

  it("loads every member's saved snapshot through the real loader and builds its model without an error", () => {
    expect(failing((m) => (m.loaded ? m.error : "snapshot did not load" + (m.error ? ` (${m.error})` : "")))).toEqual([]);
  });

  it("computes every member's headline to a finite number, or states no value with its reason", () => {
    expect(failing((m) => (m.badFigures.length > 0 ? `not finite: ${m.badFigures.join(", ")}` : null))).toEqual([]);
    expect(
      failing((m) => {
        if (m.error || !m.headline) return null;
        if (m.headline.perShare !== null) return Number.isFinite(m.headline.perShare) && m.headline.perShare > 0 ? null : `headline ${m.headline.perShare}`;
        return m.headline.reason && m.headline.reason.trim().length > 0 ? null : "no value and no reason";
      }),
    ).toEqual([]);
    // Every member names the method its headline is by.
    expect(failing((m) => (m.headline && m.headline.method.trim().length > 0 ? null : "no method named"))).toEqual([]);
  });

  it("gives every covered-with-review member a review reason, and every different-lens member its lens", () => {
    expect(failing((m) => (m.entry.state === "covered-with-review" && !(m.entry.review ?? "").trim() ? "covered-with-review with an empty review reason" : null))).toEqual([]);
    expect(failing((m) => (m.entry.state === "covered-different-lens" && !(m.entry.lens ?? m.entry.review ?? m.entry.note ?? "").trim() ? "covered-different-lens with no lens reason" : null))).toEqual([]);
    expect(failing((m) => (m.entry.state === "covered-with-notes" && !(m.entry.note ?? "").trim() ? "covered-with-notes with no note" : null))).toEqual([]);
  });

  it("records each published operating member's terminal-value lead as the band reads it back on its figures", () => {
    // The record is the lead the release published on the rule (lens.ts, recordedTerminalLead): the comparables above
    // 90%, the DCF below 88%, the recorded lead between, and the DCF wherever the comparables' value was not
    // meaningful. Read back on the same figures it gives the same record, so a stale one would change the method.
    expect(failing((m) => {
      const recorded = m.entry.terminalComps === true;
      if (m.kind !== "operating" || !m.entry.state.startsWith("covered")) return recorded ? "a terminal-value lead with no operating headline" : null;
      const share = m.terminalShare ?? null;
      const record = recordedTerminalLead(share, recorded, m.lead!);
      return record === recorded ? null : `recorded ${recorded} at a terminal share of ${share}, leading on ${m.lead}`;
    })).toEqual([]);
    // The Dec 11, 2026 shares of Alphabet, Dollar Tree, ONEOK and Targa are pinned in tests/workspace/terminalBand.test.ts.
  });

  it("resolves every member's starting peers to saved companies or saved peer figures", () => {
    expect(failing((m) => (m.peers.length > 0 ? null : "no starting peers"))).toEqual([]);
    expect(failing((m) => (m.unresolvedPeers.length > 0 ? `peers with no saved figures: ${m.unresolvedPeers.join(", ")}` : null))).toEqual([]);
  });
});
