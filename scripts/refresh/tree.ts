// Run from the trusted base. Candidate code is never imported. Only parse blobs
// and compute the complete candidate tree with a temporary index.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, mkdtempSync, unlinkSync, rmdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseArtifact,symbol } from "./artifacts";
import { digest, sha } from "../../src/data/contentDigest";
import { commit } from "./contract";

const generated = [
  "universe/pending-filings","universe/carried","demo/peers","reference/outside-filings","universe/manifest","universe/companies","reference/yields",
  "reference/peer-multiples","reference/kind-peer-figures","reference/listedMinorities","reference/lens-figures",
  "reference/betas","briefs","share-figures",
].map(name => "src/data/" + name + ".json");
const forbidden = /(?:^|[^a-z])(?:api[_ -]?key|access[_ -]?token|secret|password|authorization|SEC_CONTACT_EMAIL)\s*["']?\s*[:=]|-----BEGIN |gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
export function checkedJson(path:string, buf:Buffer, members:ReadonlySet<string>) {
  const ticker = /^src\/data\/demo\/([A-Z][A-Z0-9-]{0,9})\.json$/.exec(path)?.[1];
  if (!generated.includes(path) && (!ticker || !members.has(ticker))) throw Error("Unexpected candidate path");
  if (buf.length > (ticker ? 2 : 12) * 1024 * 1024) throw Error("Artifact too large");
  const text = new TextDecoder("utf-8",{fatal:true}).decode(buf);
  if (forbidden.test(text) || /<(?:script|iframe)\b/i.test(text)) throw Error("Sensitive data");
  const data = JSON.parse(text,(key,value) => {
    if (["__proto__","constructor","prototype"].includes(key) || /^(?:secret|password|token|api[_-]?key|authorization)$/i.test(key) ||
        typeof value === "number" && !Number.isFinite(value) ||
        typeof value === "string" && (forbidden.test(value) || /\u0000/.test(value))) throw Error("Unsafe JSON");
    return value;
  });
  if (!data || typeof data !== "object" || Array.isArray(data) || !Object.keys(data).length) throw Error("Missing data");
  parseArtifact(path.slice("src/data/".length,-5),data,members,ticker);
  return data;
}

export function candidateTree(root:string,base:string,approvedMembers:readonly string[],env:NodeJS.ProcessEnv=process.env) {
  const git = (args:string[],index?:string) => execFileSync("git",args,{cwd:root,encoding:"utf8",maxBuffer:32*1024*1024,
    env:index ? {...env,GIT_INDEX_FILE:index} : env}).trimEnd();
  if (git(["rev-parse","HEAD"]) !== commit.parse(base) || git(["rev-parse","--show-toplevel"]) !== root)
    throw Error("Unexpected Git root or base");
  const allowed = new Set(approvedMembers.map(t=>symbol.parse(t)));
  if (allowed.size !== approvedMembers.length || !allowed.size) throw Error("Invalid member list");
  if (git(["ls-files","--others","--ignored","--exclude-standard","--","src","public","scripts","tests",".github",".env*"]))
    throw Error("Unexpected ignored input");
  const files = git(["status","--porcelain=v1","-z","--untracked-files=all","--no-renames"]).split("\0").filter(Boolean);
  const changes: {path:string;sha256:string}[] = [];
  for (const line of files) {
    if (![" M ","?? "].includes(line.slice(0,3))) throw Error("Deletion, staged change or unexpected Git status");
    const path = line.slice(3);
    const stat = lstatSync(join(root,path));
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o111) || stat.size > 12*1024*1024) throw Error("Unexpected link, mode or size");
    const bytes = readFileSync(join(root,path));
    checkedJson(path,bytes,allowed);
    changes.push({path,sha256:sha(bytes)});
  }
  if (changes.length > 800) throw Error("Excess artifact count");
  const tmp = mkdtempSync(join(tmpdir(),"market-index-"));
  const index = join(tmp,"index");
  try {
    git(["read-tree",base],index);
    if (changes.length) git(["add","--",...changes.map(x=>x.path)],index);
    const tree = commit.parse(git(["write-tree"],index));
    return {tree,changes,pathsHash:verifyTree(root,base,tree,approvedMembers,changes,env)};
  } finally {
    if(existsSync(index)) unlinkSync(index);
    rmdirSync(tmp);
  }
}

// Re-read the content-addressed tree, including mode changes, so even changes
// between validation and git add cannot enter a proposal.
export function verifyTree(root:string, base:string, tree:string, approvedMembers:readonly string[],
  expected:readonly {path:string;sha256:string}[],env:NodeJS.ProcessEnv=process.env) {
  const git = (args:string[]) => execFileSync("git",args,{cwd:root,env,maxBuffer:16*1024*1024});
  const fields = git(["diff-tree","--no-commit-id","-r","--no-renames","-z",commit.parse(base),commit.parse(tree)])
    .toString().split("\0");
  if (fields.pop() !== "" || fields.length % 2) throw Error("Invalid tree");
  const names = new Set(approvedMembers);
  const result: {path:string;sha256:string}[] = [];
  for (let i=0;i<fields.length;i+=2) {
    const match = /^:(?:000000|100644) 100644 [0-9a-f]{40} ([0-9a-f]{40}) [AM]$/.exec(fields[i]);
    if (!match) throw Error("Unauthorized Git object");
    const bytes = git(["cat-file","blob",match[1]]);
    const path = fields[i+1];
    checkedJson(path,bytes,names);
    result.push({path,sha256:sha(bytes)});
  }
  const sorted = (files:typeof result) => files.sort((a,b)=>a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const hash = digest(sorted(result));
  if (hash !== digest(sorted([...expected]))) throw Error("Candidate tree differs from validated artifacts");
  return hash;
}
