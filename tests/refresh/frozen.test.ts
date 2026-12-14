import {spawnSync} from "node:child_process";
import {chmodSync,mkdtempSync,realpathSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {expect,it} from "vitest";
import {freeze,thaw} from "../../scripts/refresh/frozen";
import type {Frozen} from "../../scripts/refresh/construct";

it("binds frozen prices and other inputs to the actual base, release and run mode",()=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),"market-frozen-")));
  const input={origin:"fixture",friday:"2026-12-18",snapshots:{A:{}},outside:{},history:(symbol:string)=>({symbol})} as unknown as Frozen;
  const base="a".repeat(40),prior="b".repeat(64),dir=join(home,"frozen");
  const id=freeze(dir,base,prior,input);
  const collected=thaw(dir,id,base,prior,"fixture");
  expect(collected.history("A").symbol).toBe("A");
  expect(collected.history("^GSPC").symbol).toBe("^GSPC");
  expect(()=>freeze(dir,base,prior,input)).toThrow();
  expect(()=>thaw(dir,id,base,prior,"live")).toThrow();
  expect(()=>thaw(dir,id,base,"c".repeat(64),"fixture")).toThrow();
  expect(()=>thaw(dir,id,"c".repeat(40),prior,"fixture")).toThrow();
  expect(()=>collected.history("../A")).toThrow();
  const quote=join(dir,"market-A.json");
  chmodSync(quote,0o600);
  writeFileSync(quote,"{}");
  expect(()=>collected.history("A")).toThrow("Frozen input changed");
  writeFileSync(join(dir,"extra.json"),"{}");
  expect(()=>thaw(dir,id,base,prior,"fixture")).toThrow();
});

it("fails network calls before DNS resolution in a fresh frozen process",()=>{
  const run=spawnSync(process.execPath,["--require",resolve("scripts/refresh/offline.cjs"),"-e",`
    const assert = require("node:assert/strict");
    for (const fn of [()=>fetch("https://example.invalid"),
        ()=>require("node:https").get("https://example.invalid"),
        ()=>require("node:net").connect({host:"example.invalid",port:443})])
      assert.throws(fn,/Network disabled in frozen refresh/);
  `],{encoding:"utf8",timeout:8000,env:{NODE_ENV:"test",PATH:process.env.PATH}});
  expect(run.status,run.stderr).toBe(0);
});
