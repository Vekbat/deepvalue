// The AI filing reader's steps in the weekly collect job (.github/workflows/refresh.yml): the key reaches only the read
// step, under the memo lane's rule (tests/helpers/workflowSecrets.ts); the reserve is in the ledger before any call; the
// actual spend is recorded after a failure; and the reads travel with the proposal, which the verifier recomputes from.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FILING_LEDGER, READ_STEP } from "../../scripts/refresh/filingReaderRun";
import { expectKeysScoped, jobOf, stepOf } from "../helpers/workflowSecrets";

const workflow = readFileSync(".github/workflows/refresh.yml", "utf8");
const collect = jobOf(workflow, "collect");
const at = (name: string) => collect.indexOf("- name: " + name + "\n");

describe("the AI filing reader in the weekly workflow", () => {
  it("gives the key to the read step alone, in the collect job's own environment, and never with the GitHub token", () => {
    expectKeysScoped(workflow, "collect", "filing-ai", { ANTHROPIC_API_KEY: [READ_STEP] });
    const read = stepOf(collect, READ_STEP);
    expect(read.match(/^ {10}[A-Z_]+:/gm)).toEqual(["          ANTHROPIC_API_KEY:", "          DEEPVALUE_FILING_AI:", "          DEEPVALUE_STOP:"]);
    expect(stepOf(collect, "Plan filing reads")).toContain("HAS_ANTHROPIC_KEY: ${{ secrets.ANTHROPIC_API_KEY != '' }}");
    for (const job of ["refresh", "publish", "receipt"]) expect(jobOf(workflow, job)).not.toMatch(/ANTHROPIC|environment:/);
  });

  it("reserves the run's allowance in the ledger, and sees it listed, before the read step can call", () => {
    const order = ["Check and map SEC reports", "Plan filing reads", "Reserve the filing reader's allowance in the ledger",
      "Confirm the filing reader's reserve is in the ledger", READ_STEP, "Record the filing reader's actual spend",
      "Record the filing reader's actual spend in the ledger", "Rebuild all companies and verify the data-only tree offline"];
    const positions = order.map(at);
    expect(positions.every(p => p > 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(stepOf(collect, "Reserve the filing reader's allowance in the ledger")).toContain("if-no-files-found: error");
    expect(stepOf(collect, "Confirm the filing reader's reserve is in the ledger")).toContain("filingReaderRun.ts confirm");
    expect(stepOf(collect, READ_STEP)).toContain("if: steps.reader-confirm.outputs.confirmed == 'true'");
    expect(stepOf(collect, "Record the filing reader's actual spend")).toContain("always()");
    expect(stepOf(collect, "Record the filing reader's actual spend in the ledger")).toContain("always()");
    // The ledger reads this workflow's collect job, and knows the paid step by its name.
    expect(FILING_LEDGER).toEqual({ prefix: "filing-ledger", job: "collect", paidSteps: [READ_STEP] });
    expect(workflow).toMatch(/\n {2}collect:\n/);
  });

  it("lets the switch and the stop reach the steps that decide, and bounds the read step within the job", () => {
    for (const name of ["Check and map SEC reports", "Plan filing reads", READ_STEP]) {
      expect(stepOf(collect, name)).toContain("DEEPVALUE_FILING_AI: ${{ vars.DEEPVALUE_FILING_AI }}");
      expect(stepOf(collect, name)).toContain("DEEPVALUE_STOP: ${{ vars.DEEPVALUE_STOP }}");
    }
    const minutes = (block: string) => Number(/timeout-minutes: (\d+)/.exec(block)?.[1]);
    expect(minutes(stepOf(collect, READ_STEP))).toBe(80);
    expect(minutes(collect)).toBeGreaterThanOrEqual(75 + 80);
    // No reader step can fail the job, and so the release: each runs a script that ends green.
    for (const name of ["Plan filing reads", "Confirm the filing reader's reserve is in the ledger", READ_STEP, "Record the filing reader's actual spend"])
      expect(stepOf(collect, name)).not.toContain("continue-on-error");
  });

  it("sends the reads and the screened documents with the proposal, for the verifier to recompute every decision and replay the review", () => {
    expect(stepOf(collect, "Upload normalized candidate and evidence")).toContain("${{ runner.temp }}/filing-reads.json");
    expect(stepOf(collect, "Upload normalized candidate and evidence")).toContain("${{ runner.temp }}/filing-documents.json");
    expect(readFileSync("scripts/refresh/verifyProposal.ts", "utf8")).toContain('join(home,"proposal","filing-documents.json")');
    // The publish job downloads the whole artifact, and the proposal verifier reads the reads from it.
    expect(stepOf(jobOf(workflow, "publish"), "Retrieve only this run's proposal")).toContain('-n "proposal-$GITHUB_RUN_ATTEMPT" -D "$RUNNER_TEMP/proposal"');
    expect(readFileSync("scripts/refresh/verifyProposal.ts", "utf8")).toContain('join(home,"proposal","filing-reads.json")');
  });
});
