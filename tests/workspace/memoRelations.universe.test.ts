// =============================================================================
// Properties of the memo atoms and relations over every company in the saved data, whatever the week: no count of
// companies, no company's value and no list of held, withheld or unsolvable companies is assumed. Each relation is
// worked again here from its atoms' text, by its own arithmetic, and must agree. Named values live in the frozen
// fixture (memoRelations.fixture.test.ts).
// =============================================================================

import { beforeAll, describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import { hasSnapshot, UNIVERSE } from "@/data/universe";
import { percent } from "@/workspace/format";
import { fillSlots, memoInputFor, slotsIn, type Atom, type NumberAtom } from "@/workspace/memoAtoms";
import { memoFacts, type MemoFactsInput, type ModelFact } from "@/workspace/memoFacts";
import { memoEvidence, type MemoEvidenceResult, type Relation } from "@/workspace/memoRelations";

vi.mock("server-only", () => ({}));
const { loadCompany } = await import("@/workspace/load");

interface Company {
  ticker: string;
  kind: string;
  input: MemoFactsInput | null;
  facts: ModelFact[];
  evidence: MemoEvidenceResult;
}

const companies: Company[] = [];

beforeAll(async () => {
  const sources = resolveDataSources({ DATA_MODE: "demo" });
  for (const { ticker } of UNIVERSE.entries.filter(hasSnapshot)) {
    const loaded = await loadCompany(ticker, sources);
    if (!loaded.ok) continue;
    const input = loaded.kind === "operating" ? memoInputFor(loaded.data) : null;
    companies.push({ ticker, kind: loaded.kind, input, facts: input ? memoFacts(input) : [], evidence: memoEvidence(loaded.kind, input) });
  }
}, 600_000);

const valued = () => companies.filter((c): c is Company & { evidence: Extract<MemoEvidenceResult, { ok: true }>; input: MemoFactsInput } => c.evidence.ok);

/** A figure as written, to a number in the unit written (a percentage in percent): this test's own reading. */
function read(text: string): number {
  const negative = text.includes("(") || text.includes("−") || /-\d/.test(text);
  const magnitude = Number(text.replace(/[^\d.]/g, ""));
  return negative ? -magnitude : magnitude;
}

const EPS = 1e-9;
/** The size word, worked out again: the gap as a share of the reference, ties at 3% and 25% clear. */
function expectedSize(subject: number, reference: number): string | null {
  if (Math.abs(subject - reference) < EPS) return "close";
  if (!(reference > 0)) return null;
  const share = Math.abs(subject - reference) / reference;
  if (Math.abs(share - 0.03) < EPS || Math.abs(share - 0.25) < EPS) return "clear";
  return share < 0.03 ? "close" : share > 0.25 ? "wide" : "clear";
}

const ALLOWED_SOURCES = ["reported", "document", "derived", "market", "estimated", "input", "entry", "stored", "model"];
/** Atoms that are no memo fact and no note's figure: the new facts, and the WACC gap's share. */
const NEW_FACTS = new Set(["market.close", "company.period", "dcf.margin.average", "dcf.implied.margin", "lbo.targetReturn.minimum", "lbo.targetReturn.demanding", "dcf.waccGap.closed"]);

function checkNumbersFinite(value: unknown, path: string): void {
  if (typeof value === "number") expect(Number.isFinite(value), path).toBe(true);
  else if (Array.isArray(value)) value.forEach((item, i) => checkNumbersFinite(item, `${path}[${i}]`));
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) checkNumbersFinite(item, `${path}.${key}`);
}

describe("memo evidence over the saved universe", () => {
  it("covers operating companies only, and refuses every other company and every held or withheld valuation explicitly", () => {
    expect(valued().length).toBeGreaterThan(0);
    for (const { ticker, kind, input, facts, evidence } of companies) {
      if (kind !== "operating") {
        expect(evidence, ticker).toMatchObject({ ok: false, refused: { code: "not-operating" } });
        continue;
      }
      if (input!.lens?.filingHold) expect(evidence, ticker).toMatchObject({ ok: false, refused: { code: "filing-hold" } });
      if (!evidence.ok) {
        expect(evidence.refused.reason.length, ticker).toBeGreaterThan(0);
        // A refused company is one whose memo states no model value per share.
        if (evidence.refused.code !== "no-share-price") expect(facts.some((fact) => fact.label.startsWith("DCF value per share")), ticker).toBe(false);
      } else {
        expect(input!.quote, ticker).not.toBeNull();
      }
    }
  });

  it("gives every atom a unique stable key, a finite exact value, the text as shown and a source", () => {
    for (const { ticker, facts, evidence } of valued()) {
      const keys = evidence.atoms.map((atom) => atom.key);
      expect(new Set(keys).size, ticker).toBe(keys.length);
      const byLabel = new Map(facts.map((fact) => [fact.label, fact]));
      const used = new Set(evidence.statements.flatMap((statement) => statement.atoms));
      for (const atom of evidence.atoms) {
        const where = `${ticker} ${atom.key}`;
        expect(atom.key, where).toMatch(/^[a-z][A-Za-z.]*$/);
        expect(atom.text, where).not.toBe("—");
        expect(atom.text.length, where).toBeGreaterThan(0);
        expect(ALLOWED_SOURCES, where).toContain(atom.source.kind);
        expect(JSON.stringify(atom.source).length, where).toBeGreaterThan(20);
        if (atom.unit === "date") {
          expect(atom.iso, where).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        } else {
          expect(Number.isFinite(atom.value), where).toBe(true);
          // The text, read independently, is the shown value; the exact value rounds to it.
          const unitScale = atom.unit === "percent" ? 100 : 1;
          expect(read(atom.text), where).toBeCloseTo(atom.shown * unitScale, 9);
          expect(Math.abs(atom.value * unitScale - read(atom.text)), where).toBeLessThanOrEqual(0.5 * 10 ** -atom.decimals + EPS);
        }
        // Every atom traces to a memo fact, a note a statement restates, or a new fact with its own formula.
        if (atom.fact) {
          const fact = byLabel.get(atom.fact.label);
          expect(fact, where).toBeDefined();
          const shown = atom.fact.part ? fact!.value.split(" to ")[atom.fact.part === "low" ? 0 : 1] : fact!.value;
          expect(atom.text, where).toBe(shown);
          expect(atom.source, where).toEqual(fact!.source);
        } else if (atom.note) {
          expect(used.has(atom.key), where).toBe(true);
          const statements = evidence.statements.filter((statement) => statement.atoms.includes(atom.key));
          expect(statements.some((statement) => statement.from.value.includes(atom.text)), where).toBe(true);
        } else {
          expect(NEW_FACTS.has(atom.key), where).toBe(true);
          expect(atom.source.kind, where).toMatch(/^(model|derived|market|input)$/);
        }
      }
      // Every figure memoFacts gives is an atom or a range of two: none is dropped.
      expect(evidence.absent.filter((absent) => absent.key.startsWith("fact:")), ticker).toEqual([]);
      checkNumbersFinite(evidence, ticker);
    }
  });

  it("gives the implied margin exactly when the DCF solves it, on the DCF's own basis, and never a zero in its place", () => {
    for (const { ticker, input, evidence } of valued()) {
      const atoms = new Map(evidence.atoms.map((atom) => [atom.key, atom]));
      const engine = input.results.dcf.base.reverseDCF.impliedEbitdaMargin;
      const implied = atoms.get("dcf.implied.margin") as NumberAtom | undefined;
      const dcfBasis = input.results.financeArm ? "dcf-ex-finance-arm" : "consolidated";
      if (typeof engine === "number" && Number.isFinite(engine) && atoms.has("dcf.value.base")) {
        expect(implied?.value, ticker).toBe(engine);
        expect(implied?.text, ticker).toBe(percent(engine));
        expect(implied?.basis, ticker).toBe(dcfBasis);
        expect(implied?.assumes, ticker).toMatch(/One EBITDA margin held in every projected year/);
      } else {
        expect(implied, ticker).toBeUndefined();
        expect(evidence.absent.map((absent) => absent.key), ticker).toContain("dcf.implied.margin");
      }
      for (const key of ["dcf.margin.first", "dcf.margin.final", "dcf.margin.average"]) {
        if (atoms.has(key)) expect(atoms.get(key)!.basis, `${ticker} ${key}`).toBe(dcfBasis);
      }
      for (const key of ["company.ebitdaMargin", "history.margin.average", "dcf.implied.growth", "market.price", "dcf.value.base"]) {
        if (atoms.has(key)) expect(atoms.get(key)!.basis, `${ticker} ${key}`).toBe("consolidated");
      }
      const close = atoms.get("market.close");
      if (input.quote && !input.quote.manual) expect(close && close.unit === "date" ? close.iso : null, ticker).toBe(input.quote.asOf);
    }
  });

  it("writes statements and relations whose every figure is a slot naming an atom", () => {
    for (const { ticker, evidence } of valued()) {
      const atoms = new Map(evidence.atoms.map((atom) => [atom.key, atom]));
      for (const statement of evidence.statements) {
        for (const key of statement.atoms) expect(atoms.has(key), `${ticker} ${statement.key} ${key}`).toBe(true);
        expect(fillSlots(statement.text, atoms), ticker).not.toMatch(/\{[a-z]/);
        // A company's or peer's name may hold a digit; no other statement writes one.
        if (!["peers", "peer-excluded", "industry"].includes(statement.kind)) {
          expect(statement.text.replace(/\{[^}]+\}/g, ""), `${ticker} ${statement.key}`).not.toMatch(/\d/);
        }
      }
      const keys = evidence.relations.map((relation) => relation.key);
      expect(new Set(keys).size, ticker).toBe(keys.length);
      for (const text of [...evidence.relations.map((r) => r.text), ...evidence.filingTests.map((t) => t.text)]) {
        expect(text.replace(/\{[^}]+\}/g, ""), ticker).not.toMatch(/\d/);
        for (const key of slotsIn(text)) expect(atoms.has(key), `${ticker} ${key}`).toBe(true);
        expect(fillSlots(text, atoms), ticker).not.toMatch(/\{[a-z]/);
      }
      for (const relation of evidence.relations) {
        for (const key of slotsIn(relation.text)) expect(relation.atoms, `${ticker} ${relation.key}`).toContain(key);
        for (const key of relation.atoms) expect(atoms.has(key), `${ticker} ${relation.key} ${key}`).toBe(true);
      }
    }
  });

  it("agrees, relation by relation, with the comparison worked again from the atoms' text", () => {
    for (const { ticker, evidence } of valued()) {
      const atoms = new Map<string, Atom>(evidence.atoms.map((atom) => [atom.key, atom]));
      const ranges = new Map(evidence.ranges.map((range) => [range.key, range]));
      const number = (key: string) => atoms.get(key) as NumberAtom;
      for (const relation of evidence.relations) {
        const where = `${ticker} ${relation.key}`;
        const [, subjectKey, otherKey] = relation.key.split(":");
        if (relation.kind === "compare") {
          const a = number(subjectKey!);
          const b = number(otherKey!);
          expect([a.basis, a.measure, a.unit], where).toEqual([b.basis, b.measure, b.unit]);
          const [x, y] = [read(a.text), read(b.text)];
          expect(relation.direction, where).toBe(Math.abs(x - y) < EPS ? "level" : x > y ? "above" : "below");
          expect(relation.size, where).toBe(expectedSize(x, y));
          // Where both are shown to the same step, the exact values lie the same way round.
          if (relation.direction !== "level" && a.decimals === b.decimals) expect(Math.sign(a.value - b.value), where).toBe(relation.direction === "above" ? 1 : -1);
        } else if (relation.kind === "range") {
          const range = ranges.get(otherKey!)!;
          const [a, low, high] = [number(subjectKey!), number(range.low), number(range.high)];
          expect(new Set([a.basis, low.basis, high.basis]).size, where).toBe(1);
          const [x, l, h] = [read(a.text), read(low.text), read(high.text)];
          expect(l, where).toBeLessThanOrEqual(h);
          const direction = x < l - EPS ? "below" : x > h + EPS ? "above" : "inside";
          expect(relation.direction, where).toBe(direction);
          expect(relation.size, where).toBe(direction === "inside" ? null : expectedSize(x, direction === "above" ? h : l));
        } else if (relation.kind === "wacc-gap") {
          const [p, v] = [read(number("market.price").text), read(number("dcf.value.base").text)];
          const moved = read(number(p > v ? "dcf.value.waccLower" : "dcf.value.waccHigher").text);
          const closed = (moved - v) / (p - v);
          expect(relation.direction, where).toBe(!(closed > 0) ? "does-not-close" : closed >= 1 ? "closes-all" : "closes-part");
          if (closed > 0) expect(number("dcf.waccGap.closed").text, where).toBe(percent(closed, 0));
        } else if (relation.kind === "terminal-share") {
          const t = read(number("dcf.terminalShare").text);
          expect(read(number("dcf.enterpriseValue").text), where).toBeGreaterThan(0);
          expect(relation.direction, where).toBe(t < 0 ? "negative" : t < 50 ? "under-half" : t <= 75 ? "half-to-three-quarters" : t <= 100 ? "over-three-quarters" : "over-all");
        } else {
          checkGroup(where, relation, evidence.relations);
        }
      }
      // A refused comparison is refused for a reason that holds.
      for (const refused of evidence.refused.filter((r) => r.key.startsWith("compare:"))) {
        const [a, b] = refused.atoms.map((key) => atoms.get(key)!);
        expect(a!.basis !== b!.basis || a!.measure !== b!.measure, `${ticker} ${refused.key}`).toBe(true);
      }
    }
  });

  it("writes at most two filing tests, from consolidated thresholds that the levels order", () => {
    for (const { ticker, evidence } of valued()) {
      const atoms = new Map(evidence.atoms.map((atom) => [atom.key, atom]));
      expect(evidence.filingTests.length, ticker).toBeLessThanOrEqual(2);
      for (const test of evidence.filingTests) {
        const [strong, weak] = [atoms.get(test.strengthens.atom) as NumberAtom, atoms.get(test.weakens.atom) as NumberAtom];
        expect([strong.basis, weak.basis], ticker).toEqual(["consolidated", "consolidated"]);
        expect(strong.measure, ticker).toBe(weak.measure);
        expect(test.strengthens.side, ticker).not.toBe(test.weakens.side);
        expect(test.weakens.side, ticker).toBe(read(weak.text) > read(strong.text) ? "at-or-above" : "at-or-below");
        expect(test.text, ticker).not.toMatch(/\b(buy|sell|target price|will rise|will fall|undervalued|overvalued)\b/i);
      }
    }
  });

  it("is deterministic", () => {
    for (const { ticker, kind, input, evidence } of valued().slice(0, 40)) {
      expect(memoEvidence(kind, input), ticker).toEqual(evidence);
    }
  });
});

function checkGroup(where: string, relation: Relation, relations: Relation[]): void {
  const group = relation.group!;
  const members = group.members.map((key) => relations.find((r) => r.key === key)!);
  expect(members.every(Boolean), where).toBe(true);
  expect(new Set(members.map((member) => member.key.split(":")[1])).size, where).toBe(1);
  const count = members.filter((member) => member.direction === group.side).length;
  expect([group.count, group.of], where).toEqual([count, members.length]);
  expect(group.of, where).toBeGreaterThanOrEqual(2);
  const quantifier = count === members.length ? "all" : count === 0 ? "none" : members.length >= 3 && count === members.length - 1 ? "all-but-one" : "some";
  expect(relation.direction, where).toBe(quantifier);
  expect(group.exceptions, where).toEqual(members.filter((member) => member.direction !== group.side).map((member) => member.key));
}
