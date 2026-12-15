import { expect, it, vi } from "vitest";
import { readArchive } from "@/workspace/research";
import { archivedAmounts, reviewChanges } from "../../scripts/universe/briefReview";
import { citedNote, limitations } from "@/data/universe/transactionNotes";
import briefs from "@/data/briefs.json";

vi.mock("server-only", () => ({}));
const rows = readArchive();
it("compares against the dated price and actual archived lead, including specialists", () => {
  for (const [ticker, headline] of Object.entries({ HCA:72513, AMZN:31852, AEE:11621, JPM:24149, "BRK-B":52798, HST:2633, AFL:8452 })) {
    expect(archivedAmounts(rows.get(ticker)!).headline, ticker).toBe(headline);
  }
  const amounts = [...rows.values()].map(archivedAmounts);
  expect(amounts.filter(r => r.price !== null)).toHaveLength(500);
  expect([...rows.values()].filter(r => archivedAmounts(r).headline === null).map(r => r.ticker).sort())
    .toEqual(["APTV","FDX","HON","IFF","KKR","MRNA","SPGI","TSLA"]);
});
it("queues strictly over ten percent in either direction and distinguishes an unavailable headline", () => {
  const prior = rows.get("HCA")!;
  expect(reviewChanges(prior,{ price:513.502, headline:652.617 })).toEqual([]);
  expect(reviewChanges(prior,{ price:420.138, headline:797.643 })).toEqual([]);
  expect(reviewChanges(prior,{ price:513.503, headline:652.616 })).toEqual(["headline move over 10%","price move over 10%"]);
  expect(reviewChanges(prior,{ price:420.137, headline:797.644 })).toEqual(["headline move over 10%","price move over 10%"]);
  expect(reviewChanges(prior,{ price:466.82, headline:null })).toEqual(["headline unavailable"]);
});
it("checks the full transaction note and never attributes a queued local brief to an analyst", () => {
  const prior = rows.get("COST")!;
  const transaction = citedNote(limitations.COST);
  const current = {price:1085.86, headline:451.78, transaction};
  const reviewed = {...prior, facts:[...prior.facts,{label:"Note", group:"company",value:"Valuation withheld. " + transaction}]};
  expect(reviewChanges(prior,current)).toEqual(["transaction note"]);
  expect(reviewChanges(reviewed,current)).toEqual([]);
  expect(reviewChanges(reviewed,{...current,transaction:transaction + " Revised."})).toEqual(["transaction note"]);
  // Only while the snapshot holds dated local briefs; a memo reviewed on the current evidence is pinned instead.
  if ((briefs as Record<string, { savedOn?: string }>).COST?.savedOn === "2026-12-11") {
    expect(briefs.COST).toMatchObject({model:null,reviewReasons:expect.arrayContaining(["transaction note","headline unavailable"])});
    expect(briefs.FCX).toMatchObject({model:null,reviewReasons:expect.arrayContaining(["headline move over 10%"])});
    expect(briefs.APA).toMatchObject({model:null,reviewReasons:expect.arrayContaining(["price move over 10%"])});
  }
});
