import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { verifyRehearsal } from "./localDrill";
import { candidateTree } from "./tree";
import { commit } from "./contract";
import { webkit } from "playwright-core";

const started=Date.now();
const root = realpathSync(process.cwd());
const base = commit.parse(execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim());
const home = realpathSync(mkdtempSync(join(tmpdir(),"deepvalue-rehearsal-")));
const cwd = join(home,"stage");
const full = process.argv.slice(2).includes("--full");
assert(process.argv.slice(2).every(v=>v==="--full"),"Unknown rehearsal option");
console.log("Isolated fixture rehearsal",process.env.GITHUB_ACTIONS ? "temporary" : home,"base",base);
writeFileSync(join(home,".isolated"),base,{flag:"wx",mode:0o600});
const env:NodeJS.ProcessEnv = { NODE_ENV:"test", PATH:process.env.PATH, HOME:home, DATA_MODE:"demo",NEXT_TELEMETRY_DISABLED:"1", DEEP_REHEARSAL:home,
  TZ:"UTC", LANG:"en_US.UTF-8",GIT_CONFIG_NOSYSTEM:"1" };
// Next selects production for build and start. Do not force a test build.
Reflect.deleteProperty(env,"NODE_ENV");
// Use the file transport for the runner’s shallow or detached checkout too.
// Copy the checked-out revision only. Never copy credentials or local hooks.
execFileSync("git",["clone","--quiet","--no-local","--depth=1","--single-branch",root,cwd],{env});
execFileSync("git",["remote","remove","origin"],{cwd,env});
assert.equal(execFileSync("git",["rev-parse","HEAD"],{cwd,env,encoding:"utf8"}).trim(),base);
if (full) execFileSync("npm",["ci","--offline","--no-audit","--no-fund"],{cwd,env:{...env,npm_config_cache:execFileSync("npm",["config","get","cache"],{encoding:"utf8"}).trim()},stdio:"inherit"});
else symlinkSync(join(root,"node_modules"),join(cwd,"node_modules"),"dir");
const offline = {...env,NODE_OPTIONS:'--require="'+join(cwd,"scripts/refresh/offline.cjs")+'"'};
const run = (name:string,...args:string[])=>[ "--conditions=react-server","--import","tsx","scripts/"+name+".ts",...args ];
const options={cwd,env:offline,timeout:40*60000};
execFileSync(process.execPath,run("buildTerminal"),{...options,stdio:"inherit"});
const proof=execFileSync(process.execPath,run("refresh/collectFixture"),{...options,encoding:"utf8"}).trim();
assert.match(proof,/^[a-f0-9]{64}$/);
execFileSync(process.execPath,run("refresh/stage",proof),{...options,stdio:"inherit"});
const tickers = JSON.parse(readFileSync(join(cwd,"src/data/universe/manifest.json"),"utf8")).entries.map((t:{ticker:string})=>t.ticker);
const validated = candidateTree(cwd,base,tickers);
writeFileSync(join(home,"tree.json"),JSON.stringify(validated));
assert(validated.changes.length>0);
console.log("Validated fixture tree",validated.tree,validated.changes.length,"files");
const summary=JSON.parse(readFileSync(join(home,"rehearsal.json"),"utf8"));
assert(summary.frozenHash===proof && !summary.eligible && summary.mode==="rehearsal" && summary.beforeManifest.key!==summary.afterManifest.key);
const proofOfTree=verifyRehearsal(home);
assert.equal(proofOfTree.localDataTree,validated.tree);
assert.equal(proofOfTree.files,validated.changes.length);
if (full) {
  const failures = [];
  for (const task of ["lint","typecheck","test","build"]) {
    try {
      execFileSync("npm",["run",task],{cwd,env:{...env,npm_config_offline:"true"},stdio:"inherit",timeout:20*60000});
    } catch { failures.push(task); }
  }
  if (!failures.includes("build")) {
    for (const task of ["check/snapshot","check/valuation"]) {
      try { execFileSync(process.execPath,run(task),{...options,stdio:"inherit"}); }
      catch { failures.push(task); }
    }
    try {
      // Only the browser executable cache is shared with the parent. Profiles
      // and output are created inside the isolated run.
      const browserCache=dirname(dirname(webkit.executablePath()));
      execFileSync(process.execPath,["scripts/check/staged.mjs"],{cwd,env:{...env,
        PLAYWRIGHT_BROWSERS_PATH:browserCache,TMPDIR:home},stdio:"inherit",timeout:45*60000});
    } catch { failures.push("browser"); }
  }
  assert.deepEqual(candidateTree(cwd,base,tickers),validated);
  assert.deepEqual(failures,[],"Fixture checks failed");
}
const receipt={schema:1,mode:"rehearsal",base,eligible:false,full,
  smoke:full?JSON.parse(readFileSync(join(home,"smoke.json"),"utf8")):undefined,tree:validated.tree,pathsHash:validated.pathsHash,
  frozen:proof,independentTree:proofOfTree.localDataTree,prior:summary.beforeManifest,actual:summary.afterManifest,coverage:summary.coverage,financials:summary.financials,
  review:summary.findings.length,coverageHolds:summary.holds,elapsedMs:Date.now()-started};
writeFileSync(join(home,"receipt.json"),JSON.stringify(receipt,null,2),{flag:"wx"});
console.log("Fixture checks complete. No publication.",receipt.elapsedMs,"ms");
