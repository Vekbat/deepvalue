import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

// A real loopback server stands in for each Next build. Only the outer
// synchronous parent is terminated. The verifier must notice the lost owner.
it("closes the recovery proxy and both deployments on parent loss without a success receipt", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "deepvalue-rehearsal-")));
  const previous = join(home, "previous"), stage = join(home, "stage");
  const env: NodeJS.ProcessEnv = { NODE_ENV:"test", HOME: home, PATH: process.env.PATH, DATA_MODE: "demo", DEEP_REHEARSAL: home,
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "file" };
  const prior = { date: "2026-12-08", id: "a".repeat(64), key: "b".repeat(16) };
  const next = { date: "2026-12-18", id: "c".repeat(64), key: "d".repeat(16) };
  const file = (name: string, value: string) => writeFileSync(join(home, name), value);
  mkdirSync(previous);
  const git = (...args:string[]) => execFileSync("git",args,{cwd:previous,env,encoding:"utf8"}).trim();
  git("init","-q","--template=","-b","main");
  git("-c","user.name=Test","-c","user.email=test@example.invalid","commit","--allow-empty","-qm","fixture");
  file(".isolated",git("rev-parse","HEAD"));
  file("rehearsal.json",JSON.stringify({schema:1,mode:"rehearsal",eligible:false,beforeManifest:prior,afterManifest:next}));
  for (const name of [".next",".generated","scripts/check","node_modules/next/dist/bin"])
    mkdirSync(join(previous,name),{recursive:true});
  file("previous/.next/BUILD_ID","fixture");
  file("previous/.generated/terminal.json","{}");
  file("previous/node_modules/next/dist/bin/next",[
    'const fs=require("node:fs"),m=JSON.parse(fs.readFileSync(".generated/market.json"))',
    'const server=require("node:http").createServer((req,res)=>{',
    ' const u=new URL(req.url,"http://127.0.0.1"), v=u.searchParams.get("snapshot")',
    ' if(v && v!==m.id && v!==m.key){res.statusCode=409;return res.end(JSON.stringify({error:"stale"}))}',
    ' res.end(JSON.stringify({...m,results:[{price:1}],sources:{marketID:m.id},quote:{price:1,asOf:m.date}}))',
    '})',
    'server.listen(0,"127.0.0.1",()=>{console.log("http://127.0.0.1:"+server.address().port);fs.writeFileSync("port",String(server.address().port))})',
    'setTimeout(()=>process.exit(2),20000)',
  ].join("\n"));
  file("previous/scripts/check/public.mjs",[
    'import fs from "node:fs"',
    'process.on("SIGTERM",()=>{fs.writeFileSync("stopped","yes");process.exit(1)})',
    'fs.writeFileSync("verifying",process.env.PORT)',
    'setTimeout(()=>process.exit(2),15000)',
  ].join("\n"));
  cpSync(previous,stage,{recursive:true});
  file("previous/.generated/market.json",JSON.stringify(prior));
  file("stage/.generated/market.json",JSON.stringify(next));
  const script=resolve("scripts/check/recovery.mjs");
  const parent=spawn(process.execPath, ["-e",
    'require("node:child_process").execFileSync(process.execPath,[process.argv[1]],{stdio:"ignore"})',script],
    {cwd:stage,env,stdio:"ignore"});
  const closed=once(parent,"close");
  try {
    await expect.poll(()=>existsSync(join(stage,"verifying")),{timeout:10000}).toBe(true);
    const urls=["previous/port","stage/port","stage/verifying"].map(name=>
      "http://127.0.0.1:"+readFileSync(join(home,name),"utf8")+"/api/market-status");
    const reachable = async (url:string) => {
      try { return (await fetch(url,{signal:AbortSignal.timeout(1200)})).ok; }
      catch { return false; }
    };
    expect(await Promise.all(urls.map(reachable))).toEqual([true,true,true]);
    parent.kill("SIGTERM");
    await closed;
    await expect.poll(()=>Promise.all(urls.map(reachable)),{timeout:5000}).toEqual([false,false,false]);
    await expect.poll(()=>existsSync(join(stage,"stopped")),{timeout:3000}).toBe(true);
    expect(existsSync(join(home,"recovery.json"))).toBe(false);
  } finally {
    parent.kill("SIGTERM");
    await closed;
    rmSync(home,{force:true,recursive:true});
  }
}, 25000);
