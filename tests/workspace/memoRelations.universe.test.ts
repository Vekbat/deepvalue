// =============================================================================
// Properties of the memo atoms and relations over every company in the saved data, whatever the week: no count of
// companies, no company's value and no list of held, withheld or unsolvable companies is assumed. Each relation is
// worked again here from its atoms' text, by its own arithmetic, and must agree. Named values live in the frozen
// fixture (memoRelations.fixture.test.ts).
// =============================================================================

import { beforeAll, describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import { hasSnapshot, UNIVERSE } from "@/data/universe";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { toDcfHistoricals } from "@/engines/dcf/fromFinancials";
import { calculateDCF } from "@/engines/dcf/engine";
import { entryFigures, entryOptions } from "@/workspace/model";
import { percent } from "@/workspace/format";
import { fillSlots, memoInputFor, slotsIn, type Atom, type NumberAtom } from "@/workspace/memoAtoms";
import { memoFacts, type MemoFactsInput, type ModelFact } from "@/workspace/memoFacts";
import { memoEvidence, memoPrompt, type MemoEvidenceResult, type Relation } from "@/workspace/memoRelations";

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

// A missing or bad workspace is a reported refusal, never an omitted index entry.
async function scan(tickers: string[], load: (ticker: string) => Promise<Awaited<ReturnType<typeof loadCompany>>>) {
  const rows: Company[] = [];
  const failed: string[] = [];
  for (const ticker of tickers) {
    try {
      const loaded = await load(ticker);
      if (!loaded.ok) {
        failed.push(ticker + ": " + loaded.failure.kind);
        continue;
      }
      const input = loaded.kind === "operating" ? memoInputFor(loaded.data) : null;
      const evidence = memoEvidence(loaded.kind, input);
      if (!evidence.ok && evidence.refused.code === "invalid-input") {
        failed.push(ticker + ": " + evidence.refused.reason);
        continue;
      }
      rows.push({ ticker, kind: loaded.kind, input, facts: input && evidence.ok ? memoFacts(input) : [], evidence });
    } catch {
      failed.push(ticker + ": failed to load or evaluate");
    }
  }
  expect(rows.length + failed.length).toBe(tickers.length);
  return { rows, failed };
}

beforeAll(async () => {
  const sources = resolveDataSources({ DATA_MODE: "demo" });
  const snapshots = UNIVERSE.entries.filter(hasSnapshot);
  const { rows, failed } = await scan(snapshots.map((e) => e.ticker), (ticker) => loadCompany(ticker, sources));
  // A single issuer can fail, but a broken loader must not turn the whole suite into a no-op.
  if (snapshots.length > 1 && !rows.length) throw new Error("No saved company loaded: " + failed.join(", "));
  if (failed.length) console.warn("Memo evidence failures", failed);
  companies.push(...rows);
}, 600_000);

it("continues across an index change, failed load and new hold", async () => {
  const { rows, failed } = await scan(["NEW", "BROKEN", "HELD", "ADDED"], async (ticker) => {
    if (ticker === "BROKEN") throw new Error("simulated load error");
    if (ticker === "HELD") {
      const { companies } = JSON.parse((await import("node:fs")).readFileSync("tests/fixtures/memoRelations/dec18.json", "utf8"));
      const data = companies.CAT.workspace;
      data.lens.filingHold = { events: [] };
      return { ok: true, kind: "operating", data };
    }
    return { ok: true, kind: "bank", data: {} } as Awaited<ReturnType<typeof loadCompany>>;
  });
  expect(failed).toEqual(["BROKEN: failed to load or evaluate"]);
  expect(rows.map((r) => r.ticker)).toEqual(["NEW", "HELD", "ADDED"]);
  expect(rows[1]!.evidence).toMatchObject({ ok: false, refused: { code: "filing-hold" } });
});

const valued = () => companies.filter((c): c is Company & { evidence: Extract<MemoEvidenceResult, { ok: true }>; input: MemoFactsInput } => c.evidence.ok);

/** A figure as written, to a number in the unit written (a percentage in percent): this test's own reading. */
function read(text: string): number {
  const negative = text.includes("(") || text.includes("−") || /-\d/.test(text);
  const magnitude = Number(text.replace(/[^\d.]/g, ""));
  return negative ? -magnitude : magnitude;
}

const EPS = 1e-9;
/** The size word, worked out again: the gap as a share of the reference, ties at 3% and 25% clear. */
function expectedSize(a: NumberAtom, b: NumberAtom): string | null {
  if (read(a.text) === read(b.text)) return "close";
  const subject = a.value;
  const reference = b.value;
  if (a.unit === "percent") {
    const points = Math.abs(subject - reference) * 100;
    return points < 0.5 - EPS ? "close" : points > 5 + EPS ? "wide" : "clear";
  }
  if (!(reference > 0)) return null;
  const share = Math.abs(subject - reference) / reference;
  if (Math.abs(share - 0.03) < EPS || Math.abs(share - 0.25) < EPS) return "clear";
  return share < 0.03 ? "close" : share > 0.25 ? "wide" : "clear";
}

const ALLOWED_SOURCES = ["reported", "document", "derived", "market", "estimated", "input", "entry", "stored", "model"];
function checkNumbersFinite(value: unknown, path: string): void {
  if (typeof value === "number") expect(Number.isFinite(value), path).toBe(true);
  else if (Array.isArray(value)) value.forEach((item, i) => checkNumbersFinite(item, `${path}[${i}]`));
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) checkNumbersFinite(item, `${path}.${key}`);
}

describe("memo evidence over the saved universe", () => {
  it("covers operating companies only, and refuses every other company and every held or withheld valuation explicitly", () => {
    for (const { ticker, kind, input, evidence } of companies) {
      if (kind !== "operating") {
        expect(evidence, ticker).toMatchObject({ ok: false, refused: { code: "not-operating" } });
        continue;
      }
      if (input!.lens?.filingHold) expect(evidence, ticker).toMatchObject({ ok: false, refused: { code: "filing-hold" } });
      if (!evidence.ok) {
        expect(evidence.refused.reason.length, ticker).toBeGreaterThan(0);
      } else {
        expect(input!.quote, ticker).not.toBeNull();
      }
    }
  });

  it("gives every atom a unique stable key, a finite exact value, the memo display and a source", () => {
    for (const { ticker, facts, evidence } of valued()) {
      const keys = evidence.atoms.map((atom) => atom.key);
      expect(new Set(keys).size, ticker).toBe(keys.length);
      const byLabel = new Map(facts.map((fact) => [fact.label, fact]));
      const used = new Set(evidence.statements.flatMap((statement) => statement.atoms));
      for (const atom of evidence.atoms) {
        const where = `${ticker} ${atom.key}`;
        expect(atom.key, where).toMatch(/^[a-z][A-Za-z0-9.-]*$/);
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
          expect(Math.abs(atom.value * unitScale - read(atom.text)), where).toBeLessThanOrEqual((atom.text.startsWith("under ") || atom.text.startsWith("over ") ? 1 : 0.5) * 10 ** -atom.decimals + EPS);
        }
        // Every atom traces to a memo fact, a note a statement restates, or a new fact with its own formula.
        if (atom.fact) {
          const fact = byLabel.get(atom.fact.label);
          expect(fact, where).toBeDefined();
          const shown = atom.fact.part ? fact!.value.split(" to ")[atom.fact.part === "low" ? 0 : 1] : fact!.value;
          // Currency placement and precision are normalised in the writer view.
          if (atom.unit !== "date") {
            const decimals = shown.match(/\.(\d+)/)?.[1]?.length ?? 0;
            expect(Math.abs(read(shown) - atom.value * (atom.unit === "percent" ? 100 : 1)), where).toBeLessThanOrEqual(0.5 * 10 ** -decimals + EPS);
          }
          expect(atom.source, where).toEqual(fact!.source);
        } else if (atom.note) {
          expect(used.has(atom.key), where).toBe(true);
          const statements = evidence.statements.filter((statement) => statement.atoms.includes(atom.key));
          expect(statements.some((statement) => statement.from.value.length > 0), where).toBe(true);
        } else {
          expect(atom.source.kind, where).toMatch(/^(model|derived|market|input|reported|estimated|document)$/);
        }
        if (/^(peers|deals|announcements)\..*\.median$/.test(atom.key)) expect(atom.sample?.count, where).toBeGreaterThan(0);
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

  it("dates the acquisition of every warning that dates one, and names only facts the evidence has", () => {
    for (const { ticker, input, evidence } of valued()) {
      const warning = input!.company.warnings.find((w) => w.code === "acquisition-since-year-end");
      const day = /completed on (\d{4}-\d{2}-\d{2})/.exec(warning?.message ?? "")?.[1];
      const atom = evidence.atoms.find((a) => a.key === "company.acquisitionDate");
      expect(atom && "iso" in atom ? atom.iso : undefined, ticker).toBe(day);
      const keys = new Set(evidence.atoms.map((a) => a.key));
      for (const s of evidence.statements) for (const key of s.statedWith ?? []) expect(keys.has(key), `${ticker} ${key}`).toBe(true);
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
      for (const text of [...evidence.relations.map((r) => r.text), ...evidence.watchItems.map((t) => t.text)]) {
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
          expect(relation.size, where).toBe(expectedSize(a, b));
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
          expect(relation.size, where).toBe(direction === "inside" ? null : expectedSize(a, direction === "above" ? high : low));
        } else if (relation.kind === "wacc-gap") {
          const cents = (key: string) => {
            const s = number(key).text;
            return Number(s.replace(/[^0-9]/g, "")) * (s.includes("(") ? -1 : 1);
          };
          const price = cents("market.price");
          const base = cents("dcf.value.base");
          const moved = cents(price > base ? "dcf.value.waccLower" : "dcf.value.waccHigher");
          const span = Math.abs(price - base);
          const change = (moved - base) * Math.sign(price - base);
          const crossing = (price - base) * (price - moved) < 0;
          expect(relation.direction, where).toBe(crossing ? "crosses" : moved === price ? "reaches" : moved === base ? "unchanged" : change < 0 ? "away" : "closes-part");
          if (change > 0 && change < span) {
            const numerator = change * 100;
            const rounded = Math.floor(numerator / span) + Number(2 * (numerator % span) >= span);
            expect(number("dcf.waccGap.closed").text, where).toBe(numerator < span ? "under 1%" : numerator > span * 99 ? "over 99%" : rounded + "%");
          } else expect(atoms.has("dcf.waccGap.closed"), where).toBe(false);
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

  it("checks writer claims against independent DCF runs, including every WACC and implied rate", () => {
    for (const { ticker, input, evidence } of valued()) {
      const { company, inputs, results, quote } = input;
      const atoms = new Map(evidence.atoms.map((a) => [a.key,a]));
      const fact = (key: string) => atoms.get(key) as NumberAtom | undefined;
      const f = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
      const price = quote!.price;
      const entry = entryFigures(f, entryOptions(inputs, price));
      const mv = price * entry.dilutedShares;
      const { historicals } = toDcfHistoricals(f, { price, marketCap: quote!.marketCap ?? mv, enterpriseValue: mv + entry.netDebt });
      const a = results.dcfAssumptions.base;
      const run = (overrides: Partial<typeof a>) => calculateDCF(historicals, { ...a, ...overrides });
      const base = run({});
      for (const scenario of ["downside", "base", "upside"] as const) {
        const value = fact("dcf.value." + scenario);
        if (value) expect(calculateDCF(historicals, results.dcfAssumptions[scenario]).impliedSharePrice, ticker).toBe(value.value);
      }
      for (const [period, year] of [["first", base.projectedFinancials[0]], ["final", base.projectedFinancials.at(-1)]] as const) {
        if (!year || !fact("dcf.value.base")) continue;
        expect(fact("dcf.margin." + period)?.value, ticker).toBe(year.ebitdaMargin);
        expect(fact("dcf.growth." + period)?.value, ticker).toBe(year.revenueGrowthRate);
        expect(fact("dcf.ufcf." + period)?.value, ticker).toBe(year.ufcf);
      }
      for (const [key, shift] of [["waccLower",-0.01],["waccHigher",0.01]] as const) {
        const atom = fact("dcf.value." + key);
        if (atom) expect(run({waccOverride: base.wacc.wacc + shift}).impliedSharePrice, ticker).toBeCloseTo(atom.value, 6);
      }
      const growth = fact("dcf.implied.growth");
      if (growth) {
        const flat = (g: number) => run({revenueGrowthRates: Array(a.projectionYears).fill(g)}).impliedSharePrice;
        expect(flat(growth.value), ticker).toBeCloseTo(price, 2);
        expect(flat(growth.value + 0.0001), ticker).toBeGreaterThan(flat(growth.value - 0.0001));
        expect(run({revenueGrowthRates: a.revenueGrowthRates.map((r) => r - 0.0001)}).impliedSharePrice, ticker).toBeLessThan(base.impliedSharePrice);
      }
      const margin = fact("dcf.implied.margin");
      if (margin) {
        const cogsPercent = base.projectedFinancials.map((y,i) => (a.cogsPercent[i] ?? a.cogsPercent.at(-1)!) + y.ebitdaMargin - margin.value);
        expect(run({cogsPercent}).impliedSharePrice, ticker).toBeCloseTo(price, 2);
      }
      for (const watch of evidence.watchItems) {
        expect(evidence.lead, ticker).toBe("dcf");
        expect(base.impliedSharePrice, ticker).toBeGreaterThan(0);
        expect(fact(watch.now)?.basis, ticker).toBe("consolidated");
        expect(fact(watch.forecast)?.measure, ticker).toBe(fact(watch.now)?.measure);
        expect(watch.text, ticker).toContain("different period");
        expect(watch.text, ticker).not.toMatch(/implied|at or (above|below)/);
      }
      for (const r of evidence.relations) {
        expect(r.adjustment.length, ticker).toBe(r.reference.length + 1);
        expect(r.referencePeriods, ticker).toEqual(r.reference.map((k) => atoms.get(k)!.period));
        expect(r.atoms.some((k) => k.startsWith("deals.premium.")), ticker).toBe(false);
        if (r.group) expect(["all","all-but-one"], ticker).toContain(r.direction);
        if (r.explains) expect(r.kind, ticker).toBe("wacc-gap");
        if (results.sponsorPrice.base.tooLarge && r.atoms.some((k) => k.startsWith("lbo."))) expect(r.requiredCaveats,ticker).toContain("statement.buyoutTooLarge");
      }
      for (const atom of evidence.atoms) {
        if (atom.sample) expect(fact(atom.sample.countKey)?.value, ticker).toBe(atom.sample.count);
      }
      const writer = memoPrompt(evidence);
      const prose = [...evidence.statements, ...evidence.relations, ...evidence.watchItems].map((s) => fillSlots(s.text, atoms)).join("\n");
      expect(writer + "\n" + prose, ticker).not.toMatch(/strengthen|weaken|settles neither|not one of them|closing (?:0|100)%|takes off net cash|net cash of [−(]|by a (close|clear|wide) margin|: not the range|and Inc\.|\.\.|\b0 other announcements|undefined|NaN/);
    }
  }, 120_000);

  it("is deterministic", () => {
    for (const { ticker, kind, input, evidence } of valued()) {
      expect(memoEvidence(kind, input), ticker).toEqual(evidence);
    }
  }, 120_000);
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
