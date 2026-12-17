// Gemini G5: the trusted publisher (registerNote.mjs) refused a check subject with an underscore that the register's schema
// (pendingFilings.ts) admits, so a valid register could fail the publish step. The two now share one pattern for each field;
// this compares them character by character, on every field the note writes from a check or a held value.
import { describe, expect, it } from "vitest";
import { NAME as REGISTER_NAME, PendingFilings, SUBJECT as REGISTER_SUBJECT } from "../../scripts/refresh/pendingFilings";
import { NAME, registerLines, SUBJECT } from "../../scripts/refresh/registerNote.mjs";

const base = {
  schema: 1, asOf: "2026-12-18", releases: [],
  issuers: [{ ticker: "MMM", held: { asOf: "2026-12-11", price: 100, value: 90, method: "DCF", gap: -0.1 }, events: [],
    checks: [{ kind: "availability", subject: "field", since: "2026-12-18" }] }],
};
type Issuer = (typeof base.issuers)[number];
const withIssuer = (edit: (issuer: Issuer) => Record<string, unknown>) => ({ ...base, issuers: [edit(structuredClone(base.issuers[0]))] });
const writes = (register: unknown) => { try { registerLines(register); return true; } catch { return false; } };
/** Every printable ASCII character, and a few beyond it that a name could carry. */
const characters = [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), "é", "\u00a0", "–", "\n"];

describe("the proposal note and the register's schema", () => {
  it("share one pattern for a name and for a check's subject", () => {
    expect(String(NAME)).toBe(String(REGISTER_NAME));
    expect(String(SUBJECT)).toBe(String(REGISTER_SUBJECT));
  });

  it("agree, character by character, on a check's subject, a method change's methods and a held method", () => {
    expect(PendingFilings.safeParse(base).success).toBe(true);
    expect(writes(base)).toBe(true);
    const fields = {
      subject: (c: string) => withIssuer((i) => ({ ...i, checks: [{ ...i.checks[0], subject: "field" + c + "x" }] })),
      from: (c: string) => withIssuer((i) => ({ ...i, checks: [{ kind: "method", subject: "method", from: "DCF" + c + "x", to: "NAV", since: "2026-12-18" }] })),
      to: (c: string) => withIssuer((i) => ({ ...i, checks: [{ kind: "method", subject: "method", from: "NAV", to: "DCF" + c + "x", since: "2026-12-18" }] })),
      method: (c: string) => withIssuer((i) => ({ ...i, held: { ...i.held, method: "DCF" + c + "x" } })),
    };
    const disagree = Object.entries(fields).flatMap(([field, build]) => characters.flatMap((c) => {
      const register = build(c);
      return PendingFilings.safeParse(register).success === writes(register) ? [] : [field + " " + JSON.stringify(c)];
    }));
    expect(disagree).toEqual([]);
    // The review's case: an underscore in a field's name is admitted and written.
    const underscore = fields.subject("_");
    expect(PendingFilings.safeParse(underscore).success).toBe(true);
    expect(registerLines(underscore).join("\n")).toContain("  - model review: availability field_x · since the 2026-12-18 run, ends by rule");
  });
});
