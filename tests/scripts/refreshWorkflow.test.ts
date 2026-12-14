import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(".github/workflows/refresh.yml", "utf8").split("\n  collect:")[0];
function step(name: string) {
  const lines = workflow.split("\n");
  const index = lines.findIndex(line => line.trim() === "- name: " + name);
  const run = lines.findIndex((line,i) => i > index && line.trim() === "run: |");
  if (index < 0 || run < 0) throw Error("Missing workflow step");
  const script = [];
  for (const line of lines.slice(run+1)) {
    if (line.trim() && !line.startsWith("          ")) break;
    script.push(line.slice(10));
  }
  return script.join("\n");
}

// Execute the actual Actions bash with disposable command shims. Never use the
// host's Git identity, cloud tokens, checkout or a network connection.
function execute(name:string, values:Record<string,string>) {
  const cwd = mkdtempSync(join(tmpdir(),"refresh-shell-"));
  const summary = join(cwd,"summary");
  writeFileSync(join(cwd,"npm"), `#!/bin/bash
printf '%s\\n' "$@" >> "$RUNNER_TEMP/args"
if [[ "$*" == *market:check* && "$REPORT" == true ]]; then echo '{}' > "$RUNNER_TEMP/market-report.json"; fi
if [[ -n "$EXIT_CODE" ]]; then exit "$EXIT_CODE"; fi
exit 0
`,{mode:0o700});
  for (const cmd of ["git","gh","vercel"]) writeFileSync(join(cwd,cmd),'#!/bin/bash\ntouch attempted; exit 1\n',{mode:0o700});
  const read = (path:string)=>existsSync(path)?readFileSync(path,"utf8"):"";
  const out = spawnSync("bash",["--noprofile","--norc","-eo","pipefail","-c",step(name)],{cwd,encoding:"utf8",
    env:{NODE_ENV:"test",PATH:cwd+":/usr/bin:/bin",HOME:cwd,RUNNER_TEMP:cwd,GITHUB_STEP_SUMMARY:summary,MODE:"replay",
      SKIP:"false",TARGET_FRIDAY:"2026-12-18",...values}});
  expect(out.error).toBeUndefined();
  expect(existsSync(join(cwd,"attempted"))).toBe(false);
  return {status:out.status,args:read(join(cwd,"args")),summary:read(summary)};
}

describe("Friday report-only workflow",()=>{
  it("keeps one primary clock plus two catch-ups, and only trusted main with read access",()=>{
    expect(workflow.match(/timezone: "America\/New_York"/g)).toHaveLength(3);
    for (const cron of ["0 18 * * 5","17 20 * * 5","17 9 * * 6"]) expect(workflow).toContain('cron: "'+cron+'"');
    expect(workflow).toContain("github.ref == 'refs/heads/main'");
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain("if: always()");
    expect(workflow).not.toMatch(/pull_request_target|permissions: write|git push|gh pr|continue-on-error|\.env\.local/);
    expect(workflow.match(/secrets\.[A-Z_]+/g)).toEqual(["secrets.SEC_CONTACT_EMAIL"]);
    const probe = workflow.split("- name: Check issuer identities")[1]?.split("- name: Evaluate refresh")[0];
    expect(probe).toContain("secrets.SEC_CONTACT_EMAIL");
    expect(probe).toContain("scripts/refresh/secProbe.ts");
    expect(probe).toContain("DEEPVALUE_COLLECT_SEC");
    expect(workflow).toContain("REFRESH_COLLECT_MARKET: ${{ vars.DEEPVALUE_COLLECT_MARKET || 'true' }}");
    expect(workflow).toContain("REFRESH_COLLECT_TREASURY: ${{ vars.DEEPVALUE_COLLECT_TREASURY || 'true' }}");
    expect(workflow.indexOf("secrets.SEC_CONTACT_EMAIL")).toBeGreaterThan(workflow.indexOf("npm ci"));
    expect(workflow).toContain('REFRESH_KILL: "true"');
    expect(workflow).toContain('REFRESH_PUBLISH: "false"');
    expect(workflow).toContain('REFRESH_AI: "false"');
    expect(workflow).toContain("Record non-retryable hold");
    expect(workflow.match(/GH_TOKEN:/g)).toHaveLength(1);
  });
  it("passes manual inputs as data, without word splitting or execution",()=>{
    const attack = "abc $(touch attempted); --force";
    const result=execute("Evaluate refresh",{TICKER:attack,MODE:"investigate",REPORT:"true"});
    expect(result.status).toBe(0);
    expect(result.args.split("\n").slice(-3)).toEqual(["--ticker",attack,""]);
    expect(result.args).toContain("--friday\n2026-12-18\n");
    expect(step("Evaluate refresh")).not.toContain("${{");
  });
  it("blocks missing reports, upstream failures and partial rehearsals",()=>{
    expect(execute("Evaluate refresh",{}).status).not.toBe(0);
    expect(execute("Evaluate refresh",{MODE:"rehearsal"}).status).not.toBe(0);
    expect(execute("Evaluate refresh",{EXIT_CODE:"2",REPORT:"true"}).status).toBe(2);
    expect(execute("Reconcile saved data",{EXIT_CODE:"3"}).status).toBe(3);
  });
  it("never treats a draft PR or a failed test as a passing release",()=>{
    for (const OUTCOME of ["failure","cancelled","skipped","success",""]) {
      for(const RESULT of ["hold","diagnostic","verified","","retry"]) {
        expect(execute("Final status",{MODE:"weekly",OUTCOME,RESULT,PR:"success",TEST:"failure"}).status).toBe(1);
      }
    }
    const passed=execute("Final status",{OUTCOME:"success",RESULT:"diagnostic"});
    expect(passed.status).toBe(0);
    expect(passed.summary).toMatch(/No publication/);
    expect(execute("Final status",{OUTCOME:"success"}).status).toBe(1);
    for (const REASON of ["duplicate","active","held","unknown"]) {
      const out=execute("Final status",{SKIP:"true",REASON});
      expect(out.status).toBe(["active","duplicate"].includes(REASON)?0:1);
      expect(out.summary).toMatch(/No collection/);
    }
  });
});
