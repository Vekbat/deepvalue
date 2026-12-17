// The filing reader's backtest (scripts/refresh/filingReaderBacktest.ts): which reviewed December filings it reads, how
// it prices them and how it judges a decision against the reviewer's; and its dry run, offline from saved documents,
// which sends nothing. The paid mode is not run here: it needs a key and the owner's approval.
import Anthropic from "@anthropic-ai/sdk";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKTEST_SESSION, backtestFilings, compare, estimate, runBacktest } from "../../scripts/refresh/filingReaderBacktest";
import { ReaderPacket, readerFiling } from "../../scripts/refresh/filingReader";
import type { BatchClient } from "../../scripts/memos/providers/anthropic";
import { digest } from "@/data/contentDigest";
import { answer, anyPacket, COMPARABLES, packet } from "../helpers/filingReader";

const tally = (rows: { reviewer: string }[]) => rows.reduce<Record<string, number>>((t, r) => ({ ...t, [r.reviewer]: (t[r.reviewer] ?? 0) + 1 }), {});

describe("the filing reader's backtest", () => {
  it("reads the weekly reader's own December candidates, or with --all every member 8-K, each with the reviewer's decision", () => {
    const filings = backtestFilings();
    // The same 35 the replay a week later reads (filingReaderReplay.test.ts).
    expect(tally(filings)).toEqual({ authorization: 2, commitment: 2, declared: 6, "filed-basis": 7, governance: 8, guidance: 4, pending: 4, reconciled: 2 });
    const all = backtestFilings(true);
    expect(all.length).toBeGreaterThan(filings.length);
    expect(all.every(f => /^8-K(\/A)?$/.test(f.event.form))).toBe(true);
    // With --all it also faces the filings the reviewer withheld, Costco's results release among them.
    expect(all.some(f => f.symbol === "COST" && f.event.accession === "0000909832-26-000181" && f.reviewer === "withhold")).toBe(true);
    for (const f of all) expect(f.sources.length).toBeGreaterThan(0);
  });

  it("calls unsafe only a filing published that the reviewer withheld or noted", () => {
    const outcomes = ["clear", "note", "withhold"] as const;
    const verdicts = (reviewer: "governance" | "filed-basis" | "withhold") => outcomes.map(outcome => compare({ outcome }, reviewer));
    expect(verdicts("governance")).toEqual(["agrees", "stricter", "stricter"]);
    expect(verdicts("filed-basis")).toEqual(["unsafe", "agrees", "stricter"]);
    expect(verdicts("withhold")).toEqual(["unsafe", "unsafe", "agrees"]);
  });

  it("prices a run at most by every read's ceiling, and as expected at the cost estimate's central rates", () => {
    const text = "On December 15, 2026, the Company completed the issuance of $2 billion aggregate principal amount of senior notes.";
    const long = "<p>" + "The Company reported revenue of $1.1 billion and operating income of $300 million. ".repeat(4000) + "</p>";
    const packets = [packet(text, null), packet(text, long, { event: { ...packet(text, null).event, accession: "0000796343-26-000202" } })];
    const missing = ReaderPacket.parse({ ...packets[0]!, primary: undefined, exhibit: undefined, missing: "a document it links to is not on sec.gov",
      event: { ...packets[0]!.event, accession: "0000796343-26-000203" }, eventDigest: digest({ symbol: "ADBE", event: { ...packets[0]!.event, accession: "0000796343-26-000203" } }) });
    // A filing the code's own scan withholds (an amount in another currency) is never sent, so it costs nothing.
    const foreign = packet("On December 15, 2026, the Company completed the issuance of C$3 billion of senior notes.", null,
      { event: { ...packets[0]!.event, accession: "0000796343-26-000204" } });
    const cost = estimate([...packets, missing, foreign], COMPARABLES);
    expect([cost.filings, cost.missing, cost.screened]).toEqual([2, 1, 1]);
    expect(cost.rows[1]!.truncated).toBe(true);
    expect(cost.worstCase).toBeGreaterThan(cost.firstCeilings);
    expect(cost.central).toBeLessThan(cost.firstCeilings);
    // The long exhibit is sent only up to its cap: its first read costs at most about $0.13, not a dollar.
    expect(cost.rows[1]!.first).toBeLessThan(0.15);
  });

  it("with --all, reads and decides every member 8-K, those the weekly reader never reads among them (I6)", async () => {
    const filings = backtestFilings(true);
    // 57ccd46b refused these: the packets were checked as the weekly reader's, and ADBE's 8-K is not one it reads.
    const others = filings.filter(f => !readerFiling(f.event));
    expect(others.some(f => f.symbol === "ADBE")).toBe(true);
    const text = (filed: string) => "On " + filed + ", the Board of Directors of the Company approved an amendment to the Company's bylaws.";
    const packets = filings.map(f => anyPacket(text(f.event.filed), null, f));
    // A Message Batches API that ends each batch at once and answers each read from its own document, by its own model.
    const sent: Anthropic.Messages.BatchCreateParams[] = [];
    const ended = (id: string) => ({ id, processing_status: "ended" }) as Anthropic.Messages.MessageBatch;
    const batches: BatchClient = {
      async create(body) { sent.push(body); return ended("msgbatch_" + (sent.length - 1)); },
      async retrieve(id) { return ended(id); },
      async cancel(id) { return ended(id); },
      async results(id) {
        const body = sent[Number(id.split("_")[1])]!;
        return (async function* () {
          for (const r of body.requests) {
            const quoted = /On \d{4}-\d{2}-\d{2}, the Board[^.]*\./.exec(JSON.stringify(r.params.messages))![0];
            const value = answer(quoted, { event: { kind: "governance", quote: quoted }, effect: { status: "none", quote: quoted } });
            yield { custom_id: r.custom_id, result: { type: "succeeded", message: { id: "msg", type: "message", role: "assistant", model: r.params.model,
              stop_reason: "end_turn", stop_sequence: null, content: [{ type: "text", text: JSON.stringify(value), citations: null }],
              usage: { input_tokens: 6000, output_tokens: 1500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } } } as unknown as
              Anthropic.Messages.MessageBatchIndividualResponse;
          }
        })();
      },
    };
    const start = Date.parse("2026-12-18T12:00:00Z");
    const { reads, decisions, report } = await runBacktest(filings, packets, COMPARABLES, 20, batches, () => new Date(start));
    expect(sent.map(b => b.requests.length)).toEqual([filings.length]);
    for (const r of sent[0]!.requests) expect(r.custom_id).toMatch(new RegExp("^r1-" + start / 1000 + "-1-[0-9a-f]{36}$"));
    expect(reads.reads).toHaveLength(filings.length);
    expect(decisions).toHaveLength(filings.length);
    for (const d of decisions) expect([d.symbol, d.outcome, d.rule]).toEqual([d.symbol, "clear", "no-effect"]);
    expect(report.map(r => r.accession).sort()).toEqual(filings.map(f => f.event.accession).sort());
    expect(decisions.every(d => d.asOf === BACKTEST_SESSION)).toBe(true);
    // Packets for other filings are refused before anything is sent.
    await expect(runBacktest(filings.slice(1), packets, COMPARABLES, 20, batches)).rejects.toThrow(/other filings/);
    expect(sent).toHaveLength(1);
  });

  it("dry-runs offline from saved documents, and sends nothing without --confirm-spend, a key and no stop", () => {
    const dir = mkdtempSync(join(tmpdir(), "filing-backtest-"));
    try {
      const filings = backtestFilings();
      writeFileSync(join(dir, "packets.json"), JSON.stringify(filings.map(f =>
        packet("On " + f.event.filed + ", the Board of Directors of the Company approved an amendment to the bylaws.", null, f))));
      const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath,
        ["--conditions=react-server", "--import", "tsx", "scripts/refresh/filingReaderBacktest.ts", "--dir", dir, ...args],
        { encoding: "utf8", timeout: 120_000, env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: dir, ...env } });
      const dry = run([]);
      expect(dry.status, dry.stderr).toBe(0);
      expect(dry.stdout).toContain("35 reviewed December filing(s) the weekly reader would read; 35 with documents, 0 without.");
      expect(dry.stdout).toContain("Dry run: nothing was sent to Anthropic.");
      const saved = JSON.parse(readFileSync(join(dir, "estimate.json"), "utf8")) as { filings: number; worstCase: number };
      expect(saved.filings).toBe(35);
      expect(saved.worstCase).toBeLessThan(60);
      const keyless = run(["--confirm-spend"]);
      expect([keyless.status, keyless.stderr.trim()]).toEqual([2, "Filing reader backtest: ANTHROPIC_API_KEY is not set: nothing is sent"]);
      const stopped = run(["--confirm-spend"], { DEEPVALUE_STOP: "true", ANTHROPIC_API_KEY: "sk-ant-test-not-used" });
      expect([stopped.status, stopped.stderr.trim()]).toEqual([2, "Filing reader backtest: DEEPVALUE_STOP is true: nothing is sent"]);
      expect(run(["--max-dollars", "100"]).stderr).toContain("--max-dollars must be more than 0 and at most 60");
      expect(run(["--all"]).stderr).toContain("Set SEC_CONTACT_EMAIL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
