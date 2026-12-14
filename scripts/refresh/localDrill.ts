// There is no production adapter in this module. The fixture proof below can
// never enter release(). Only the tests supply a synthetic release candidate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { linkSync, readdirSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import { digest, sha } from "../../src/data/contentDigest";
import { MarketManifest, MarketStatus } from "../../src/data/marketStatus";
import { shift } from "../../src/data/reference/exchangeCalendar";
import { symbol } from "./artifacts";
import { commit } from "./contract";
import { Conflict, Release, type ReleasePort } from "./release";
import { candidateTree, checkedJson, verifyTree } from "./tree";

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const main = "refs/heads/main";
const alias = "refs/synthetic/public";
const empty = "0".repeat(40);

function sandbox() {
  const home = realpathSync(mkdtempSync(join(tmpdir(),"deepvalue-local-drill-")));
  const env:NodeJS.ProcessEnv = {
    NODE_ENV:"test", HOME:home, TMPDIR:home, PATH:process.env.PATH, GIT_CONFIG_NOSYSTEM:"1",
    GIT_CONFIG_GLOBAL:"/dev/null", GIT_TERMINAL_PROMPT:"0", GIT_ALLOW_PROTOCOL:"file",
    GIT_NO_LAZY_FETCH:"1", GIT_CONFIG_COUNT:"2", GIT_CONFIG_KEY_0:"core.hooksPath",
    GIT_CONFIG_VALUE_0:"/dev/null", GIT_CONFIG_KEY_1:"credential.helper", GIT_CONFIG_VALUE_1:"",
    GIT_AUTHOR_NAME:"Offline drill", GIT_AUTHOR_EMAIL:"synthetic@invalid",
    GIT_COMMITTER_NAME:"Offline drill", GIT_COMMITTER_EMAIL:"synthetic@invalid",
  };
  const root = join(home,"data"), remote = join(home,"synthetic.git");
  const git = (cwd:string) => (args:string[],input?:string) => execFileSync("git",args,
    {cwd,env,input,encoding:"utf8",stdio:["pipe","pipe","pipe"]}).trimEnd();
  const local = git(root), bare = git(remote);
  const cleanup = () => rmSync(home,{recursive:true,force:true});
  mkdirSync(root);
  // Avoid the Xcode launcher on every individual blob read on macOS.
  if (process.platform==="darwin") {
    const bin = local(["--exec-path"]);
    if (isAbsolute(bin) && existsSync(join(bin,"git"))) env.PATH=bin+":"+env.PATH;
  }
  local(["init","-b","main","--template="]);
  return {home,root,remote,env,local,bare,cleanup};
}

// Rebuild the full tree using a fresh Git index, read-only base objects and
// only approved generated files. Never use the stage's Git config or index.
export function verifyRehearsal(home:string) {
  assert((process.env.DATA_MODE??"demo")==="demo" && dirname(home)===realpathSync(tmpdir()) &&
    /^deepvalue-rehearsal-[a-zA-Z0-9]+$/.test(basename(home)) && realpathSync(home)===home,
    "Expected isolated fixture rehearsal");
  function read(path:string) {
    const file = join(home,path);
    const stat = lstatSync(file);
    assert(stat.isFile() && stat.nlink===1 && !(stat.mode & 0o111) && stat.size<=12*1024*1024 &&
      realpathSync(file)===file,"Unexpected rehearsal input");
    return readFileSync(file);
  }
  const base = commit.parse(read(".isolated").toString());
  const report = z.object({schema:z.literal(1), mode:z.literal("rehearsal"), eligible:z.literal(false),
    frozenHash:hash, beforeManifest:MarketManifest, afterManifest:MarketManifest,
  }).parse(JSON.parse(read("rehearsal.json").toString()));
  const index = read("frozen/index.json");
  assert.equal(sha(index),report.frozenHash);
  const frozen = JSON.parse(index.toString());
  assert(frozen.origin==="fixture" && frozen.base===base && frozen.prior===report.beforeManifest.id,"Fixture lineage");
  assert.deepEqual(JSON.parse(read("stage/.generated/market.json").toString()),report.afterManifest);
  const proof = z.strictObject({tree:commit, pathsHash:hash, changes:z.array(z.strictObject({
    path:z.string().regex(/^src\/data\/(?:[a-z]+\/)?[A-Za-z0-9-]+\.json$/), sha256:hash,
  })).min(1).max(800)}).parse(JSON.parse(read("tree.json").toString()));
  const objects = join(home,"stage/.git/objects");
  assert(realpathSync(objects)===objects && !existsSync(join(objects,"info/alternates")));
  const {root,env,local,cleanup} = sandbox();
  try {
    env.GIT_ALTERNATE_OBJECT_DIRECTORIES=objects;
    const universe = JSON.parse(local(["show",base+":src/data/universe/manifest.json"]));
    const members = z.array(z.object({ticker:symbol})).parse(universe.entries).map(e=>e.ticker);
    const allowed = new Set(members);
    assert(members.length===allowed.size && members.length===report.afterManifest.companies);
    local(["read-tree",base]);
    for (const {path,sha256} of proof.changes) {
      const bytes = read(join("stage",path));
      assert.equal(sha(bytes),sha256,"Fixture changed after validation");
      checkedJson(path,bytes,allowed);
      const file = join(root,path);
      mkdirSync(dirname(file),{recursive:true});
      writeFileSync(file,bytes,{flag:"wx"});
    }
    local(["add","--",...proof.changes.map(c=>c.path)]);
    const localDataTree = local(["write-tree"]);
    assert.equal(localDataTree,proof.tree,"Fixture tree mismatch");
    const pathsHash = verifyTree(root,base,localDataTree,members,proof.changes,env);
    assert.equal(pathsHash,proof.pathsHash);
    return {mode:report.mode,eligible:report.eligible,fixtureTree:proof.tree,localDataTree,pathsHash,files:proof.changes.length};
  } finally { cleanup(); }
}

const members = ["SYNTH"];
const dataPath = "src/data/reference/kind-peer-figures.json";
const provider = "Synthetic Public Quotes";
function syntheticData(date:string,price:number) {
  return {description:provider,priceDate:date,written:date,companies:{SYNTH:{ticker:"SYNTH",price,priceAsOf:date}}};
}
function manifest(data:ReturnType<typeof syntheticData>) {
  const date = data.priceDate;
  return MarketManifest.parse({schema:1,id:digest(data),key:digest(data.companies).slice(0,16),
    date,treasury:date,membership:date,betaWeek:shift(date,-4),companies:1,outsidePeers:0,
    reviewed:0,local:1,pointInTime:false});
}
const deployment = (revision:string) => "dpl_Synthetic"+commit.parse(revision);
const revision = (id:string) => {
  assert(id.startsWith("dpl_Synthetic"));
  return commit.parse(id.slice("dpl_Synthetic".length));
};

// Tests only. A new port reads the existing receipts, refs, public pointer,
// suspension marker and staged files after a simulated runner interruption.
export function syntheticDrill() {
  const box = sandbox();
  try { return prepare(box); }
  catch (error) { box.cleanup(); throw error; }
}

function prepare({home,root,remote,env,local,bare,cleanup}:ReturnType<typeof sandbox>) {
  const old = syntheticData("2026-12-11",100), next = syntheticData("2026-12-18",102);
  const previous = manifest(old), snapshot = manifest(next);
  const branch = "refs/heads/synthetic/"+snapshot.id;
  const suspended = join(home,"synthetic-suspended");
  const source = join(root,dataPath);
  mkdirSync(dirname(source),{recursive:true});
  writeFileSync(source,JSON.stringify(old));
  const universe = join(root,"src/data/universe/manifest.json");
  mkdirSync(dirname(universe));
  writeFileSync(universe,JSON.stringify({description:provider,asOf:old.priceDate,
    entries:[{ticker:"SYNTH",name:"Synthetic Company",cik:"0000000000"}]}));
  local(["add","--","src/data"]);
  local(["commit","-m","Synthetic baseline"]);
  const base = local(["rev-parse","HEAD"]);
  local(["init","--bare","-b","main","--template=",remote]);
  local(["push",remote,main]);
  writeFileSync(source,JSON.stringify(next));
  const proof = candidateTree(root,base,members,env);
  const ref = (name:string) => bare(["for-each-ref","--format=%(objectname)",name]);
  const tree = (sha:string) => bare(["rev-parse",commit.parse(sha)+"^{tree}"]);
  const artifact = (id:string) => join(home,deployment(revision(id)),"market.json");
  function stage(sha:string) {
    const data = JSON.parse(bare(["show",commit.parse(sha)+":"+dataPath]));
    const market = manifest(data);
    const file = artifact(deployment(sha));
    mkdirSync(dirname(file));
    writeFileSync(file,JSON.stringify({...market,expected:market.date,status:"current",revision:sha}),{flag:"wx"});
  }
  stage(base);
  bare(["update-ref",alias,base,empty]);

  const receipts = (id:string) => join(home,"synthetic-receipts",hash.parse(id));
  function history(id:string) {
    const dir = receipts(id);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).sort().map(name=>Release.parse(JSON.parse(readFileSync(join(dir,name),"utf8"))));
  }
  function proposal() {
    const [head,t,parent] = bare(["for-each-ref","--format=%(objectname) %(tree) %(parent)",branch]).split(" ");
    if (!head) return null;
    return {pr:1,head,base:parent,tree:t,checks:"passed" as const,
      pathsHash:verifyTree(remote,base,t,members,proof.changes,env)};
  }
  function open():ReleasePort {
    return {
      load:async id=>history(id).at(-1),
      append:async (prior,value)=>{
        const record = Release.parse(value);
        const prefix = receipts(record.id);
        mkdirSync(prefix,{recursive:true});
        const records = history(record.id);
        assert.deepEqual(records.at(-1),prior,"Stale synthetic receipt");
        // Publish a complete file only when this sequence number is unused.
        const tmp = join(home,randomUUID());
        writeFileSync(tmp,JSON.stringify(record),{flag:"wx",flush:true});
        linkSync(tmp,join(prefix,String(records.length).padStart(6,"0")));
      },
      policy:async ()=>({required:[provider],approved:new Set([provider])}),
      guard:async ()=>({lock:true,trusted:true,protectedMain:true,automaticAlias:false,
        publish:!existsSync(suspended),reportOnly:false}),
      suspend:async ()=>{writeFileSync(suspended,"Synthetic publication suspended");},
      main:async ()=>ref(main),
      alias:async ()=>deployment(ref(alias)),
      proposal:async id=>id===snapshot.id ? proposal() : null,
      propose:async c=>{
        assert(c.snapshot.id===snapshot.id && c.run.base===base && c.tree===proof.tree && c.pathsHash===proof.pathsHash);
        const head = local(["commit-tree",proof.tree,"-p",base,"-m","Synthetic proposal"]);
        local(["push","--force-with-lease="+branch+":",remote,head+":"+branch]);
        return proposal()!;
      },
      merge:async (pr,parent,head)=>{
        assert.equal(pr,1);
        const merged = bare(["commit-tree",tree(head),"-p",commit.parse(parent),"-p",head,"-m","Synthetic merge"]);
        try {
          bare(["update-ref","--stdin"],"start\nverify "+branch+" "+head+"\nupdate "+main+" "+merged+" "+parent+"\nprepare\ncommit\n");
        } catch { throw new Conflict("Synthetic merge conflict"); }
      },
      merged:async ()=>{
        const [sha,t,parent,head] = bare(["for-each-ref","--format=%(objectname) %(tree) %(parent)",main]).split(" ");
        return sha===base ? null : {sha,tree:t,parent,head};
      },
      stage:async sha=>stage(sha),
      deployment:async sha=>{
        const id = deployment(sha);
        return existsSync(artifact(id)) ? {id,sha,tree:tree(sha),production:true,ready:true,ci:"passed"} : null;
      },
      assign:async (from,to)=>{
        assert(existsSync(artifact(to)));
        bare(["update-ref",alias,revision(to),revision(from)]);
      },
      smoke:async (id,sha,key,snapshotId,isPublic)=>{
        const actual = isPublic ? deployment(ref(alias)) : id;
        const status = MarketStatus.safeParse(JSON.parse(readFileSync(artifact(actual),"utf8")));
        if (!status.success) return false;
        const {revision,expected,status:state,...data} = status.data;
        return actual===id && id===deployment(sha) && revision===sha && expected===data.date && state==="current" &&
          data.key===key && data.id===snapshotId && digest(data)===digest(sha===base ? previous : snapshot);
      },
    };
  }
  // Race the checked values without exposing a caller-selected ref or command.
  function supersede(which:"base"|"head") {
    const name = which==="base" ? main : branch;
    const old = ref(name);
    const newer = bare(["commit-tree",tree(old),"-p",old,"-m","Synthetic concurrent edit"]);
    bare(["update-ref",name,newer,old]);
    return newer;
  }
  return {root,base,previous,snapshot,provider,proof,open,supersede,history,artifact,cleanup};
}
