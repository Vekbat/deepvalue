/** Offline replay across every saved operating company. */
import { attribution } from "../src/terminal/attributionEngine";
import { snapshot } from "../src/terminal/data";

async function verifyAttribution() {
  const { rows, key } = await snapshot();
  const operating = rows.filter((r) => r.kind === "operating");
  let cases = 0,
    peers = 0,
    worst = 0,
    screenChecks = 0;
  const failures: string[] = [];
  for (const row of operating) {
    const result = await attribution(row.ticker);
    if (!result?.upside || !result.downside) {
      failures.push(row.ticker + " · unavailable DCF");
      continue;
    }
    if (result.peer) peers++;
    for (const bridge of [result.upside, result.downside]) {
      const endpoint = bridge.effects.reduce((v, e) => v + e.delta, bridge.start);
      const error = Math.abs(endpoint - bridge.end);
      if (!(error <= 1e-7)) failures.push(row.ticker + " · bridge error " + error);
      worst = Math.max(worst, error);
      cases++;
    }
    // The monitor stores rounded cents. The extra tolerance is solely for
    // floating-point arithmetic at a half-cent boundary.
    if (row.valuation?.dcf != null) {
      if (Math.abs(row.valuation.dcf - result.upside.start) > 0.0050001)
        failures.push(row.ticker + " · monitor DCF mismatch");
      screenChecks++;
    }
  }
  console.log({ key, operating: operating.length, cases, peers, screenChecks, worst, failures });
  if (!operating.length || failures.length) process.exitCode = 1;
}
void verifyAttribution();
