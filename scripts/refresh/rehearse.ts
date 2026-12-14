import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { candidateTree } from "./tree";
import { commit } from "./contract";

const root = realpathSync(process.cwd());
const base = commit.parse(execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim());
const home = realpathSync(mkdtempSync(join(tmpdir(),"deepvalue-rehearsal-")));
const cwd = join(home,"stage");
const full = process.argv.slice(2).includes("--full");
assert(process.argv.slice(2).every(v=>v==="--full"),"Unknown rehearsal option");
console.log("Private fixture rehearsal",home,"base",base);
writeFileSync(join(home,".isolated"),base,{flag:"wx",mode:0o600});
const env = { PATH:process.env.PATH, HOME:home, DATA_MODE:"demo",NEXT_TELEMETRY_DISABLED:"1", DEEP_REHEARSAL:home,
  TZ:"UTC", LANG:"en_US.UTF-8",GIT_CONFIG_NOSYSTEM:"1" };
execFileSync("git",["clone","--quiet","--local","--no-hardlinks","--single-branch",root,cwd],{env});
execFileSync("git",["remote","remove","origin"],{cwd,env});
assert.equal(execFileSync("git",["rev-parse","HEAD"],{cwd,env,encoding:"utf8"}).trim(),base);
if (full) execFileSync("npm",["ci","--offline","--no-audit","--no-fund"],{cwd,env:{...env,npm_config_cache:execFileSync("npm",["config","get","cache"],{encoding:"utf8"}).trim()},stdio:"inherit"});
else symlinkSync(join(root,"node_modules"),join(cwd,"node_modules"),"dir");
const offline = {...env,NODE_OPTIONS:'--require="'+join(cwd,"scripts/refresh/offline.cjs")+'"'};
for (const script of ["buildTerminal","refresh/stage"]) {
  execFileSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/"+script+".ts"],{cwd,env:offline,stdio:"inherit",timeout:40*60000});
}
const tickers = JSON.parse(readFileSync(join(root,"src/data/universe/manifest.json"),"utf8")).entries.map((t:{ticker:string})=>t.ticker);
const validated = candidateTree(cwd,base,tickers);
writeFileSync(join(home,"tree.json"),JSON.stringify(validated));
console.log("Validated fixture tree",validated.tree,validated.changes.length,"files");
if (full) {
  const failures = [];
  for (const task of ["lint","typecheck","test","build"]) {
    try {
      execFileSync("npm",["run",task],{cwd,env:{...env,npm_config_offline:"true"},stdio:"inherit",timeout:20*60000});
    } catch { failures.push(task); }
  }
  if (!failures.includes("build")) execFileSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/check/snapshot.ts"],{cwd,env:offline,stdio:"inherit"});
  assert.deepEqual(candidateTree(cwd,base,tickers),validated);
  assert.deepEqual(failures,[],"Fixture checks failed");
}
