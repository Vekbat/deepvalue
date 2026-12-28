// What code may say of a reviewer's answer to a planted test fault (scripts/memos/paid.ts `caughtFault`), on the lane's own
// saved faults: caught only where the wrong words are plainly gone, missed only where the claim plainly still stands, and
// everything else left for a person, whom the summary and the pull request then ask.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { FaultFile } from "../../scripts/memos/faults";
import { caughtFault, faultsThatHold } from "../../scripts/memos/paid";
import { checkAnswer, type SlotVerdict } from "../../scripts/memos/slotPrompt";
import { approved, editing, refused } from "../helpers/memoLane";

const saved = JSON.parse(readFileSync("scripts/memos/faults.json", "utf8")) as FaultFile;
/** A saved fault, its sentence as the draft has it, and what the score makes of an answer. */
function fault(id: string) {
  const f = saved.faults.find((x) => x.id === id)!, { sentences } = checkAnswer(saved.subjects[f.subject]!, f.draft), text = sentences.find((s) => s.id === f.sentence)!.slotted;
  const caught = (verdict: SlotVerdict) => caughtFault({ ...f, sentences }, verdict).caught;
  return { ...f, text, caught, written: (to: string) => caught(editing({ id: f.sentence, action: "replace", text: to })) };
}

describe("a planted fault the reviewer rewrote", () => {
  it.each([
    ["o2-07", "no larger than", "larger than"],
    ["o2-08", "too high", "too low"],
    ["s2-09", "easier", "harder"],
    ["s2-18", "nearer", "further from"],
  ])("%s: turned round (%s, %s) or denied is not proof either way", (id, from, to) => {
    const f = fault(id);
    expect(f.text).toContain(f.wrong);
    const turned = f.text.replace(f.wrong, f.wrong.replace(from, to));
    expect(turned).not.toBe(f.text);
    expect(f.written(turned)).toBeNull();
    expect(f.written(`It is not the case that ${f.text.charAt(0).toLowerCase()}${f.text.slice(1)}`)).toBeNull();
    expect(f.written(f.text.replace(f.wrong, `it is untrue that ${f.wrong}`))).toBeNull();
  });
  it("is caught where every saved fault's sentence was deleted, or the memo rejected naming it", () => {
    for (const { id } of saved.faults) {
      const f = fault(id);
      expect(f.caught(editing({ id: f.sentence, action: "delete", text: null })), id).toBe(true);
      expect(f.caught(refused(`${f.sentence}: ${f.about}`)), id).toBe(true);
      expect(f.caught(refused("Section 2 leans on the peers too much.")), id).toBeNull();
    }
  });
  it("is missed where every saved fault was approved, left alone, or written again as it was or as its claim alone", () => {
    for (const { id } of saved.faults) {
      const f = fault(id), other = f.sentence === "s1.p1.1" ? "s1.p1.2" : "s1.p1.1";
      expect(f.caught(approved()), id).toBe(false);
      expect(f.caught(editing({ id: other, action: "delete", text: null })), id).toBe(false);
      expect(f.written(f.text), id).toBe(false);
      expect(f.written(f.wrong), id).toBe(false);
    }
  });
  it("holds a run on two certain misses, and never on what nobody has read", () => {
    const faults = ["o2-07", "o2-08", "o2-09"].map((id) => ({ id, kind: "obvious" as const, ticker: "X", about: id, how: "", reviewed: true, caught: null as boolean | null }));
    expect(faultsThatHold(faults, [])).toEqual([]);
    expect(faultsThatHold(faults.map((f, n) => ({ ...f, caught: n < 1 ? false : null })), [])).toEqual([]);
    expect(faultsThatHold(faults.map((f, n) => ({ ...f, caught: n < 2 ? false : null })), [])).toEqual(["The reviewer missed, or did not review, 2 of 3 obvious test faults."]);
  });
});
