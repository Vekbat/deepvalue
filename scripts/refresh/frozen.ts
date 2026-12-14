// Write-once input directory. The collector returns the index hash separately
// so a later stage cannot substitute its own observations or list of symbols.
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { z } from "zod";
import { sha } from "../../src/data/contentDigest";
import { commit } from "./contract";
import type { Frozen } from "./construct";
import type { MarketHistory } from "./marketData";

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const file = z.string().regex(/^(?:inputs|market-(?:[A-Z][A-Z0-9-]{0,9}|_GSPC))\.json$/);
const index = z.strictObject({schema:z.literal(1),base:commit,prior:hash,origin:z.enum(["fixture","live"]),
  files:z.record(file,hash),friday:z.iso.date()});
type Origin=z.infer<typeof index>["origin"];
function market(ticker:string) {
  assert(ticker!=="_GSPC","Invalid security");
  return file.parse("market-"+(ticker==="^GSPC"?"_GSPC":ticker)+".json");
}
export function freeze(dir:string,base:string,prior:string,input:Frozen) {
  const {history,...evidence}=input;
  const files:Record<string,string>={};
  mkdirSync(dir,{mode:0o700});
  const put=(name:string,data:unknown)=>{
    const bytes=JSON.stringify(data,(_,v)=>{
      if(typeof v==="number"&&!Number.isFinite(v)) throw Error("Invalid numeric observation");
      return v;
    });
    writeFileSync(join(dir,name),bytes,{mode:0o400,flag:"wx"});
    return sha(bytes);
  };
  files["inputs.json"]=put("inputs.json",evidence);
  for(const ticker of [...Object.keys(input.snapshots),...Object.keys(input.outside),"^GSPC"].sort()){
    const name=market(ticker);
    files[name]=put(name,history(ticker));
  }
  return put("index.json",index.parse({schema:1,base,prior,friday:input.friday,origin:input.origin,files}));
}
export function thaw(dir:string,expected:string,base:string,prior:string,origin:Origin):Frozen {
  assert.equal(realpathSync(dir),dir);
  const read=(name:string,id:string)=>{
    const path=join(dir,name);
    const stat=lstatSync(path);
    assert(stat.isFile() && stat.nlink===1 && stat.size<=(name==="inputs.json"?128:3)*1024*1024,"Invalid input file");
    const bytes=readFileSync(path);
    assert.equal(sha(bytes),hash.parse(id),"Frozen input changed");
    return JSON.parse(bytes.toString("utf8"));
  };
  const proof=index.parse(read("index.json",expected));
  assert(proof.base===base && proof.prior===prior && proof.origin===origin,"Frozen input lineage");
  const raw=read("inputs.json",proof.files["inputs.json"]) as Omit<Frozen,"history">;
  assert(raw.friday===proof.friday && raw.origin===origin,"Frozen target changed");
  const names=["inputs.json",...[...Object.keys(raw.snapshots),...Object.keys(raw.outside),"^GSPC"].map(market)].sort();
  assert.deepEqual(Object.keys(proof.files).sort(),names);
  assert.deepEqual(readdirSync(dir).sort(),[...names,"index.json"].sort());
  return {...raw,history:(ticker:string)=>{
    const name=market(ticker);
    return read(name,proof.files[name]) as MarketHistory;
  }};
}
