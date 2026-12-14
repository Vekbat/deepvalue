import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import file from "@/data/reference/listedMinorities.json";
import { lastSession, shift } from "@/data/reference/exchangeCalendar";
import { buildMinorities, REVIEWED_OWNERSHIP, validateMinorities } from "../../scripts/refresh/minorities";
import { minorityFixture } from "../../scripts/refresh/minoritiesFixture";
import { writeMinorities } from "../../scripts/universe/listed-minorities";

const session = "2026-12-18";
describe("listed minority claims", () => {
  it("reconciles all six actual dependencies on the subsidiary snapshot's US session", () => {
    // MPLX and Imperial Oil are quoted in USD. Local HK and AU sessions may differ.
    const date = file.parents.MPC.priceDate;
    expect(file.parents.XOM.priceDate).toBe(date);
    expect(Object.keys(validateMinorities(file,date).parents).sort()).toEqual(["LVS","MGM","MPC","NWSA","WYNN","XOM"]);
    const changed = structuredClone(file);
    changed.parents.LVS.minorityValueUsd += 1;
    expect(() => validateMinorities(changed,date)).toThrow();
    expect(() => validateMinorities(file,lastSession(shift(date,-1)))).toThrow();
  });

  it("rejects the original six claims after a date-only roll and requires new captures to match all parents", async () => {
    const quotes = await Promise.all(Object.keys(file.parents).map(async ticker => {
      const parent = JSON.parse(await readFile("src/data/demo/"+ticker+".json","utf8"));
      expect(parent.quote.ticker).toBe(ticker);
      return parent.quote as { ticker:string; price:number; asOf:string };
    }));
    const date = quotes[0].asOf;
    expect(new Set(quotes.map(q=>q.asOf)).size).toBe(1);
    // A diagnostic moves only quote dates. The immutable legacy capture must
    // remain valid on its own date and must fail the manifest's release check.
    if (file.parents.MPC.priceDate !== date) {
      expect(file.parents.MPC.priceDate).toBe("2026-12-08");
      expect(date > "2026-12-08").toBe(true);
      expect(Object.fromEntries(quotes.map(q=>[q.ticker,q.price]))).toEqual({
        LVS:37.26, WYNN:84.20, MGM:33.71, MPC:362.08, XOM:162.74, NWSA:27.06,
      });
      expect(validateMinorities(file,"2026-12-08")).toBe(file);
      expect(() => validateMinorities(file,date)).toThrow();
    } else {
      expect(() => validateMinorities(file,date)).not.toThrow();
    }
  });

  it("reproduces full precision from unowned basis points and local market caps, independently of input order", () => {
    const data = minorityFixture();
    const saved = buildMinorities(data,session);
    const expected = {
      LVS:8093379566*10.15512*0.12764015*2520/10000,
      WYNN:5239417465*3.837*0.12764015*2800/10000,
      MGM:3799703801*9.65*0.12764015*4400/10000,
      MPC:1013208863*59.11*3600/10000,
      XOM:472011797*123.45*3040/10000,
      NWSA:130859812*161.72*0.6581234*3800/10000,
    };
    for (const [name,value] of Object.entries(expected)) expect(saved.parents[name].minorityValueUsd).toEqual(Math.round(value));
    data.observations.reverse();
    data.fx.reverse();
    expect(JSON.stringify(buildMinorities(data,session))).toBe(JSON.stringify(saved));
  });

  it("applies the September stakes to Dec 11 and pins each live filing, including the retained Imperial annual basis", () => {
    const day = "2026-12-11";
    const data = minorityFixture(day);
    data.provider = "Yahoo Finance";
    expect(() => buildMinorities(data,day)).toThrow(/ownership filing needs review/);
    for (const row of data.observations) {
      row.ownership = { ...REVIEWED_OWNERSHIP[row.parent as keyof typeof REVIEWED_OWNERSHIP] };
    }
    // Captured Dec 11 Hong Kong closes and USD per HKD. The former annual
    // basis used 25.20% and 28% minorities instead of 24.44% and 29%.
    data.observations[0].price = 10.130000114440918;
    data.observations[1].price = 3.8299999237060547;
    data.fx[0].close = 0.12771391868591309;
    data.fx[0].published = "2026-12-11T22:30:00.000Z";
    const saved = buildMinorities(data,day);
    expect(saved.parents.LVS).toMatchObject({
      parentShare:0.7556, ownershipFiled:"2026-10-23T20:09:33.000Z", minorityValueUsd:2559050116,
      ownershipSource:expect.stringContaining("10-Q for 2026-09-30 (0001300514-26-000103)"),
    });
    expect(saved.parents.WYNN).toMatchObject({
      parentShare:0.71, ownershipFiled:"2026-11-05T21:42:09.000Z", minorityValueUsd:743221043,
      ownershipSource:expect.stringContaining("10-Q for 2026-09-30 (0001174922-26-000079)"),
    });
    expect(saved.parents.XOM.ownershipSource).toContain("10-K for 2025-12-31 (0000049938-26-000009)");
    for (const change of [
      {form:"10-K"}, {accession:"0001300514-26-000013"}, {filed:"2026-10-23T20:09:34.000Z"},
      {quote:"74.80% ownership of Sands China Ltd"}, {parentShare:0.748}, {period:"2025-12-31"},
    ]) {
      const altered = structuredClone(data);
      Object.assign(altered.observations[0].ownership, change);
      expect(() => buildMinorities(altered,day)).toThrow(/ownership filing needs review/);
    }
    const stale = structuredClone(saved);
    stale.parents.WYNN.ownershipFiled = "2026-03-02T21:13:13.000Z";
    expect(() => validateMinorities(stale,day)).toThrow(/ineligible ownership/);
    saved.parents.LVS.ownershipSource = saved.parents.LVS.ownershipSource.replace("000103", "000013");
    expect(() => validateMinorities(saved,day)).toThrow(/ineligible ownership/);
  });

  it("uses a local prior close only when supported by independent holiday evidence, keeping US FX and filing dates", () => {
    const data = minorityFixture();
    data.observations.find(s=>s.parent==="NWSA")!.priceDate = "2026-12-17";
    expect(()=>buildMinorities(data,session)).toThrow(/stale local/);
    const closures = { AUD:{session,previous:"2026-12-17",reference:"synthetic local closure"} };
    const saved = buildMinorities(data,session,closures);
    expect(saved.parents.NWSA).toMatchObject({priceDate:"2026-12-17", fxDate:session, sharesAsOf:"2026-06-30", ownershipAsOf:"2026-06-30"});
    expect(()=>validateMinorities(saved,session)).toThrow();
    expect(()=>validateMinorities(saved,session,closures)).not.toThrow();
  });

  it("ignores future or after-close share reports and rejects competing eligible counts", () => {
    const data = minorityFixture();
    const reports = data.observations[0].shares;
    reports.push({count:100,asOf:"2026-09-30",published:session+"T21:01:00Z"},{count:300,asOf:"2026-12-31",published:"2027-01-01T00:00:00Z"});
    expect(buildMinorities(data,session).parents.LVS.shares).toBe(8093379566);
    reports.push({...reports[0],count:456});
    expect(()=>buildMinorities(data,session)).toThrow(/ambiguous/);
    reports.splice(0,1);
    reports.pop();
    expect(()=>buildMinorities(data,session)).toThrow(/eligible/);
  });

  it("holds late, missing, inverted and conflicting rates and changes to the approved annual report", () => {
    expect(()=>buildMinorities(minorityFixture(session,true),session)).toThrow(/delayed/);
    for (const change of [
      (d:ReturnType<typeof minorityFixture>)=>d.fx.pop(),
      (d:ReturnType<typeof minorityFixture>)=>d.fx[1].close=1/d.fx[1].close,
      (d:ReturnType<typeof minorityFixture>)=>d.fx[0].date="2026-12-17",
      (d:ReturnType<typeof minorityFixture>)=>d.observations[2].ownership.quote+=" unchanged",
      (d:ReturnType<typeof minorityFixture>)=>d.observations[3].ownership.parentShare=0.2,
      (d:ReturnType<typeof minorityFixture>)=>d.observations[1].currency="USD",
      (d:ReturnType<typeof minorityFixture>)=>d.observations[1].ownership.filed=session+"T21:01:00Z",
      (d:ReturnType<typeof minorityFixture>)=>d.observations[0]=d.observations[2],
    ]) {
      const data = minorityFixture();
      change(data);
      expect(()=>buildMinorities(data,session)).toThrow();
    }
    const saved = buildMinorities(minorityFixture(),session);
    saved.parents.WYNN.usdPerUnit += 0.001;
    expect(()=>validateMinorities(saved,session)).toThrow(/inconsistent/);
  });

  it("never replaces the prior file with a partial collection",async()=>{
    const path = join(await mkdtemp(join(tmpdir(),"minorities-")),"claims.json");
    await writeFile(path,"previous");
    const data = minorityFixture();
    data.observations.pop();
    await expect(writeMinorities(path,data,session)).rejects.toThrow();
    expect(await readFile(path,"utf8")).toBe("previous");
    await writeMinorities(path,minorityFixture(),session);
    expect(JSON.parse(await readFile(path,"utf8"))).toEqual(buildMinorities(minorityFixture(),session));
  });
});
