import { execFileSync } from "node:child_process";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { candidateTree, checkedJson, verifyTree } from "../../scripts/refresh/tree";
import { digest } from "@/data/contentDigest";
import saved from "@/data/share-figures.json";

const path="src/data/share-figures.json";
const next = {...saved,computed:saved.computed+1};
const members=["HCA"];
function setup() {
  const home=realpathSync(mkdtempSync(join(tmpdir(),"release-remote-")));
  const root=join(home,"working"),remote=join(home,"test.git");
  mkdirSync(join(root,"src","data"),{recursive:true});
  const env={NODE_ENV:"test" as const, HOME:home, PATH:process.env.PATH, GIT_CONFIG_NOSYSTEM:"1",
    GIT_ALLOW_PROTOCOL:"file",GIT_TERMINAL_PROMPT:"0",GIT_AUTHOR_NAME:"Local Test",GIT_AUTHOR_EMAIL:"test@invalid",
    GIT_COMMITTER_NAME:"Local Test",GIT_COMMITTER_EMAIL:"test@invalid"};
  const run=(cwd:string,...args:string[])=>execFileSync("git",args,{cwd,env,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  const git=(...args:string[])=>run(root,...args);
  const upstream=(...args:string[])=>run(remote,...args);
  git("init","-b","main");
  git("init","--bare","-b","main",remote);
  git("remote","add","origin",remote);
  const file=join(root,path);
  writeFileSync(file,JSON.stringify(saved));
  writeFileSync(join(root,".gitignore"),".env*\n*.private\n");
  git("add",path,".gitignore");
  git("commit","-m","Baseline");
  const base=git("rev-parse","HEAD");
  git("push","origin","main");
  writeFileSync(file,JSON.stringify(next));
  return {root,remote,base,file,git,upstream};
}

it("creates a single data proposal on a disposable bare remote and re-reads its tree before a guarded merge",()=>{
  const {root,remote,base,git,upstream}=setup();
  const result=candidateTree(root,base,members);
  const branch="refs/heads/market/"+digest(next);
  const revision=git("commit-tree",result.tree,"-p",base,"-m","Propose generated data only");
  git("push","origin",revision+":"+branch);
  const head=upstream("rev-parse",branch);
  expect(head).toBe(revision);
  expect(upstream("rev-parse",head+"^")).toBe(base);
  const tree=upstream("rev-parse",head+"^{tree}");
  expect(verifyTree(remote,base,tree,members,result.changes)).toBe(result.pathsHash);
  expect(JSON.parse(upstream("show",head+":"+path))).toEqual(next);
  expect(()=>verifyTree(remote,base,tree,members,[])).toThrow("differs");
  // Re-read the head and base in a single git transaction. No network.
  const merged=upstream("commit-tree",tree,"-p",base,"-p",head,"-m","Checked data");
  const merge=(expected:string,prior:string)=>execFileSync("git",["update-ref","--stdin"],{cwd:remote,stdio:["pipe","pipe","pipe"],
    input:"start\nverify "+branch+" "+expected+"\nupdate refs/heads/main "+merged+" "+prior+"\nprepare\ncommit\n"});
  expect(()=>merge(base,base)).toThrow();
  expect(()=>merge(head,head)).toThrow();
  expect(upstream("rev-parse","main")).toBe(base);
  merge(head,base);
  expect(upstream("rev-parse","main^{tree}")).toBe(tree);
  expect(()=>merge(head,base)).toThrow();
  expect(upstream("for-each-ref","--format=%(refname)","refs/heads/market/")).toBe(branch);
  expect(git("status","--short")).toBe("M "+path);
  expect(git("rev-parse","HEAD")).toBe(base);
},15000);

it("guards against ignored inputs, links, mode changes and source edits even on a local remote",()=>{
  for(const attack of ["source","link","hardlink","mode","ignored","staged","ignored source"]) {
    const {root,file,base,git}=setup();
    if(attack==="source")writeFileSync(join(root,"src/data/version.ts"),"export default 1");
    if(attack==="link")symlinkSync(file,join(root,"src/data/HCA.json"));
    if(attack==="hardlink")linkSync(file,join(root,"src/data/HCA.json"));
    if(attack==="mode")chmodSync(file,0o755);
    if(attack==="ignored")writeFileSync(join(root,".env.local"),"fixture");
    if(attack==="ignored source")writeFileSync(join(root,"src/data/file.private"),"fixture");
    if(attack==="staged")git("add",path);
    expect(()=>candidateTree(root,base,members),attack).toThrow();
    if(attack==="source"||attack==="link"||attack==="mode"){
      git("add","src");
      expect(()=>verifyTree(root,base,git("write-tree"),members,[])).toThrow();
    }
  }
},20000);

it("refuses malformed or sensitive data before forming a commit",()=>{
  const parse=(v:string,file=path)=>checkedJson(file,Buffer.from(v),new Set(members));
  expect(parse(readFileSync(path,"utf8"))).toEqual(saved);
  for(const bad of ['{"asOf":"unknown"}','{"__proto__":{}}','{"password":"dummy"}','{"nested":"sample@invalid.example"}',
    '{"value":1e999}','[]','null','{"start":"<script>"}',JSON.stringify({...saved,extra:true})]) expect(()=>parse(bad)).toThrow();
  for(const p of ["src/data/../config.json","src/data/demo/UNLISTED.json","package.json","src/data/universe/peers.json",
    "src/data/demo/HCA.json","src/data/briefs.json",".github/workflows/refresh.yml"]) expect(()=>parse(JSON.stringify(saved),p)).toThrow();
  expect(()=>checkedJson(path,Buffer.alloc(12*1024*1024+1),new Set(members))).toThrow("too large");
});
