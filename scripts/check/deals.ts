/**
 * Read-only reconciliation of the saved announcement and outcome libraries.
 * See docs/terminal/DEALS.md before enabling the optional EDGAR text search.
 */
import assert from "node:assert/strict";
import { PRECEDENT_LIBRARY } from "../../src/data/precedents/library";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { outcomes } from "../../src/terminal/outcomes";

const { deals, builtOn } = PRECEDENT_LIBRARY;
const sec = "https://www.sec.gov/Archives/edgar/data/";
const releaseHosts = new Set(["kraton.com", "clearlake.com", "investors.wm.com", "www.renesas.com"]);
const args = process.argv.slice(2);
const showRows = args.includes("--rows");
const live = args.includes("--edgar");
const selected = args.find((arg) => arg.startsWith("--id="))?.slice(5);
const client = live
  ? new EdgarClient({ contactEmail: process.env.SEC_CONTACT_EMAIL ?? "", minIntervalMs: 350, maxAttempts: 2 })
  : null;
const requested = deals.filter((d) => !selected || d.id === selected);
assert(requested.length, "Unknown announcement ID");

function median(xs: number[]) {
  const sorted = [...xs].sort((a, b) => a - b);
  return {
    n: sorted.length,
    median:
      sorted.length < 3
        ? null
        : (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2,
  };
}
function stats(closed: boolean) {
  const set = deals.filter(
    (d) => d.industryGroup === "Chemicals" && (!closed || outcomes[d.id]?.status === "Completed"),
  );
  const multiples = set.flatMap((d) =>
    d.ebitda != null && d.ebitda > 0 && d.enterpriseValue > 0 && d.enterpriseValue <= 35 * d.ebitda
      ? [d.enterpriseValue / d.ebitda]
      : [],
  );
  const premiums = set.flatMap((d) => (d.premium == null ? [] : [d.premium * 100]));
  return { deals: set.length, evEbitda: median(multiples), premiumPercent: median(premiums) };
}
function normalized(s: string) {
  return s
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#\d+|#x[\da-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
const canonical = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// This locator deliberately surfaces uncertain matches to the reviewer. It
// cannot certify an outcome, change its date or write data back to the app.
async function locate(d: (typeof deals)[number], event: NonNullable<(typeof outcomes)[string]>) {
  if (!client || !event.source.startsWith(sec)) return null;
  assert(d.pressRelease.startsWith(sec));
  const age = 86400000;
  const eventText = normalized(await client.getText(event.source, age));
  const bidText = normalized(await client.getText(d.pressRelease, age));
  const date = canonical(
    new Date(event.date).toLocaleDateString("en-US", {
      timeZone: "UTC",
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
  );
  const compact = canonical(eventText);
  const anchor =
    event.status === "Terminated"
      ? /terminat(?:ed|ion|ing)/
      : /(?:mergedwith|completed|consummat(?:ed|ion)|completionof|closingdate|acquired|changeincontrol)/;
  const dateOffsets = [];
  let index = compact.indexOf(date);
  while (index >= 0) {
    if (anchor.test(compact.slice(Math.max(index - 330, 0), index + 500))) dateOffsets.push(index);
    index = compact.indexOf(date, index + date.length);
  }
  return {
    targetInEvent: [d.target, d.targetName].some((t) => compact.includes(canonical(t))),
    buyerInBidOrEvent: [canonical(bidText), compact].some((s) => s.includes(canonical(d.acquirer))),
    dateNearEventInNormalizedText: dateOffsets,
  };
}

async function run() {
  const ids = new Set(deals.map((d) => d.id));
  assert.equal(ids.size, deals.length);
  for (const id of Object.keys(outcomes)) assert(ids.has(id), "Orphaned outcome " + id);
  const counts = {
    announcements: requested.length,
    completed: 0,
    terminated: 0,
    pending: 0,
    unverified: 0,
    reportDateOnly: 0,
    sec: 0,
    targetCik: 0,
    release: 0,
    office: 0,
    buyerClass: 0,
    financing: 0,
    roundedBridges: 0,
  };
  let missing = 0,
    review = 0,
    loaded = 0;
  for (const d of requested) {
    const event = outcomes[d.id];
    const residual = d.equityValue + d.netDebtAndOtherClaims - d.enterpriseValue;
    // Reported amounts round to $0.1m and diluted shares to 0.01m.
    assert(Math.abs(residual) <= 0.10000001, d.id + " EV bridge");
    if (Math.abs(residual) > 1e-8) counts.roundedBridges++;
    assert(
      Math.abs(d.offerPrice * d.dilutedShares - d.equityValue) <= 0.05000001 + d.offerPrice * 0.005,
      d.id + " equity bridge",
    );
    if (!event) {
      counts.unverified++;
      console.log(JSON.stringify({ id: d.id, issue: "No outcome" }));
      continue;
    }
    assert.equal(new Date(event.date).toISOString().slice(0, 10), event.date);
    assert(event.date >= d.announced && event.date <= builtOn, d.id + " chronology");
    const source = new URL(event.source);
    assert.equal(source.protocol, "https:");
    assert.notEqual(event.source, d.pressRelease);
    if (event.source.startsWith(sec)) {
      counts.sec++;
      if (event.source.startsWith(sec + Number(d.cik) + "/")) counts.targetCik++;
    } else {
      assert(releaseHosts.has(source.hostname));
      counts.release++;
    }
    if (event.status === "Completed") counts.completed++;
    else if (event.status === "Terminated") counts.terminated++;
    else counts.pending++;
    if (event.reported) counts.reportDateOnly++;
    if (event.office) counts.office++;
    if (event.buyer) counts.buyerClass++;
    if (event.financing) counts.financing++;
    let locator;
    if (client && event.source.startsWith(sec)) {
      try {
        locator = await locate(d, event);
        loaded++;
        if (!locator?.buyerInBidOrEvent || !locator.targetInEvent || !locator.dateNearEventInNormalizedText.length)
          review++;
      } catch {
        missing++;
        console.error(d.id + " · SEC text unavailable. Revisit the source before drawing a conclusion.");
      }
    }
    if (showRows || live || selected)
      console.log(
        JSON.stringify({
          id: d.id,
          target: d.target,
          buyer: d.acquirer,
          announced: d.announced,
          offer: d.offerPrice,
          terms: d.pressRelease,
          event,
          locator,
        }),
      );
  }
  console.log(
    JSON.stringify(
      {
        libraryDate: builtOn,
        counts,
        chemicalsAll: stats(false),
        chemicalsCompleted: stats(true),
        edgar: live ? { loaded, missing, review } : "offline",
      },
      null,
      2,
    ),
  );
  if (missing > 0 || counts.unverified) process.exitCode = 1;
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
