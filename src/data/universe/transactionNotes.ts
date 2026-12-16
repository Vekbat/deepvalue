import type { CompanyFinancials } from "@/data/model";

// These are limitations on the last filed basis, never adjustments to cash,
// operating profit, net debt or diluted shares. A later statement covering
// the event supersedes the note. Attach only after the full review window.
export const reviewClose = "2026-12-11";
interface Limitation {
  through: string;
  accession: string;
  /** Earlier filings of the same kind this note also covers, by accession. A note covers nothing else. */
  covers?: readonly string[];
  withhold?: true;
  text: string;
}
export const limitations: Readonly<Record<string, Limitation>> = {
  STE: {
    through: "2026-12-09", accession: "0001193125-26-492126", withhold: true,
    text: "STERIS bought Xodus on December 9 for $2.1bn in cash before adjustments, with up to $150m contingent. The $500m loan funded only part of the price. The accounts omit the acquired operations and the full financing.",
  },
  BA: {
    through: "2026-12-01", accession: "0001193125-26-491269", withhold: true,
    text: "Boeing transferred Wisk, SkyGrid, Insitu and affiliates to Archer on December 1. The accounts still include the transferred businesses and omit the 155,306,835 Archer shares and two warrants received. The warrants first become exercisable in December 2027.",
  },
  GDDY: {
    through: "2026-12-10", accession: "0001609711-26-000141", withhold: true,
    text: "GoDaddy settled a $750m repurchase of 7,464,840 shares on December 10. The accounts predate the buyback, $2.53bn of convertible notes and related capped calls. The announced December 23 redemption was still pending at the December 11 close.",
  },
  APO: {
    through: "2026-12-09", accession: "0001858681-26-000074",
    text: "Apollo announced a roughly $196m cash purchase of half of James Belardi’s partnership interest and a separate donation of about $183m of shares. Settlement and the source of the shares remain unconfirmed. The valuation retains reported ownership and dilution.",
  },
  NWSA: {
    through: "2026-12-10", accession: "0001564708-26-000280",
    // The three daily buyback reports of December 8, 9 and 10, reviewed as one.
    covers: ["0001564708-26-000278", "0001564708-26-000279"],
    text: "News Corp reported purchases of 84,051 Class A and 36,585 Class B shares on December 8–10. Class B includes depositary interests. The October Class A records differ by 180,704 shares across dates. The model retains filed dilution because purchases alone do not establish cancellations.",
  },
  CRL: {
    through: "2026-12-10", accession: "0000950103-26-019111",
    text: "Charles River issued $1.15bn of convertible notes on December 10. Filed net debt predates the proceeds and $84.2m capped calls. The model assumes no early conversion or completion of planned debt repayments.",
  },
  BDX: {
    through: "2026-12-09", accession: "0001140361-26-047566",
    text: "BD issued €500m of notes on December 9. Filed net debt predates the issue. No separate dollar adjustment was made without matching proceeds, uses and exchange rates.",
  },
  CRH: {
    through: "2026-12-08", accession: "0001193125-26-491083",
    text: "CRH exchanged Arcosa notes on December 8. The model retains filed debt. Adding the replacement notes without removing the old obligations would double count the exchange.",
  },
  RIVN: {
    through: "2026-12-08", accession: "0001874178-26-000076",
    text: "Rivian issued 20,005,282 Class A shares for $250m on December 8. The filed share and net cash figures predate receipt of the funds. The issuance does not establish a new weighted diluted count.",
  },
  BJ: {
    through: "2026-12-11", accession: "0001104659-26-136456",
    text: "BJ’s borrowed $500m on December 11 to refinance existing debt. The model retains filed net debt. The $1bn credit limit includes undrawn capacity.",
  },
  ADBE: {
    through: "2026-11-27", accession: "0000796343-26-000177",
    text: "Adobe released results through November 27. The release includes fourth-quarter cash flows and buybacks. The valuation uses the earlier filed statements and diluted share count.",
  },
  AVGO: {
    through: "2026-11-01", accession: "0001730168-26-000089",
    text: "Broadcom released results through November 1. The model still uses the earlier filed period. The $20bn buyback authorization does not establish shares retired.",
  },
  COST: {
    // The November 22 statement still carries the cash and a dividend payable.
    through: "2026-11-24", accession: "0000909832-26-000181",
    withhold: true,
    text: "Costco traded ex-dividend on November 24, 2026. The dividend payable was $13.314bn at November 22 for the $30 per share special dividend. The August cash balance predates this distribution and overstates cash available to new buyers.",
  },
  SNPS: {
    through: "2026-10-31", accession: "0001193125-26-491035",
    text: "Synopsys released results through October 31. The model retains the earlier filed statements. The annual release includes a $380.527m divestiture gain that should be separated from recurring operating earnings.",
  },
};

/** Whether a note was written for this exact filing: its own accession, or one it names in `covers`. */
export function noteCovers(entry: Limitation | undefined, accession: string): entry is Limitation {
  return !!entry && (entry.accession === accession || !!entry.covers?.includes(accession));
}

export function citedNote(entry: Limitation) {
  return entry.text.replace(/\.$/, "") + " (SEC " + entry.accession + ").";
}

export function transactionNote(company: CompanyFinancials, asOf?: string | null) {
  const entry = limitations[company.identity.ticker];
  const end = company.ltm.incomeStatement?.date ?? company.annual.incomeStatements.at(-1)?.date;
  if (!entry || !asOf || asOf < reviewClose || !end || end >= entry.through) return;
  return citedNote(entry);
}
