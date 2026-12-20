import { CarriedList } from "@/data/marketStatus";
import { carriedIssuers, savedRegisterDate } from "@/data/universe/filingHolds";

export const dynamic = "force-static";

/**
 * Every member the saved release carries (scripts/refresh/carried.ts), none left out, each with the date its values are
 * from (null where it is withheld), the run that first carried it, its flag and its reasons in the words its page gives.
 * The market status (/api/market-status) gives the count and names the first few; this is the full list.
 */
export function GET() {
  const issuers = carriedIssuers();
  return Response.json(CarriedList.parse({ asOf: savedRegisterDate(), count: issuers.length, issuers }));
}
