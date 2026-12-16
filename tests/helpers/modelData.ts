// The saved models with no filing hold applied. A weekly release may withhold any issuer pending SEC review
// (src/data/universe/pending-filings.json); tests that verify a model's own figures read it here, so a legitimate hold
// in the published register neither fails them nor leaves the model untested. Tests of what a reader sees use the
// published snapshot() and research(), which apply the holds.
import { buildSnapshot, research, type Snapshot } from "@/terminal/data";

let cached: Promise<Snapshot> | undefined;

export const modelSnapshot = () => (cached ??= buildSnapshot({ holds: false }));
export const modelResearch = (ticker: string) => research(ticker, { holds: false });
