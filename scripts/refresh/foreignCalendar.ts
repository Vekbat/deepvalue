import { shift } from "../../src/data/reference/exchangeCalendar";

// Cash equity closures only. HKEX circulars CT/075/25 and CT/077/26,
// ASX Trade cash market calendars 2026 and 2027. The provisional 2028
// dates require confirmation against exchange notices before use.
const calendars = {
  HKD: [
    "0101 0217 0218 0219 0403 0406 0407 0501 0525 0619 0701 1001 1019 1225",
    "0101 0208 0209 0326 0329 0405 0513 0609 0701 0916 1001 1008 1227",
    "0126 0127 0128 0404 0414 0417 0501 0502 0529 1002 1004 1026 1225 1226",
  ],
  AUD: [
    "0101 0126 0403 0406 0608 1225 1228",
    "0101 0126 0326 0329 0614 1227 1228",
    "0103 0126 0414 0417 0425 0612 1225 1226",
  ],
};
// The earliest local time a session's closing auction can match. This is a conservative threshold for accepting a
// repeated final bar, not proof of how Yahoo stamps every official close: when no auction match occurs, ASX can fall
// back to the last trade and HKEX to a reference price, and such a close may carry an earlier stamp. A repeat stamped
// before this time is rejected and the run fails closed; a single bar is unaffected.
// HKEX: the Closing Auction Session ends at a random time between 16:08 and 16:10, or between 12:08 and 12:10 on a
// half day, which has no afternoon session. Trading hours:
// https://www.hkex.com.hk/Services/Trading-hours-and-Severe-Weather-Arrangements/Trading-Hours/Securities-Market?sc_lang=en
// Half days are listed on page 2 of CT/075/25 (2026) and CT/077/26 (2027):
// https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2025/ce_SEHK_CT_075_2025.pdf
// https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2026/ce_SEHK_CT_077_2026.pdf
// ASX: the CSPA runs at 16:10:00 plus up to 30 seconds after a pre-CSPA phase without matching. Trading hours:
// https://www.asx.com.au/markets/market-resources/trading-hours-calendar/cash-market-trading-hours
// On the early-close days the CSPA runs at 14:10:00 plus up to 30 seconds. For 2026 see notice 1245.26.10 and its
// attachment: https://www.asxonline.com/content/asxonline/public/notices/2026/october/1245.26.10.html
// For 2027 the trading calendar gives the same footnote as for 2026, "normal trading ceases at 14:10":
// https://www.asx.com.au/markets/market-resources/trading-hours-calendar/cash-market-trading-hours/trading-calendar
// Read either way, nothing matches in continuous trading at or after 14:10, and the CSPA matches no earlier.
// Both exchanges are yet to publish 2028 half days. Until they are confirmed, any 2028 half day keeps the full-day
// time and a repeated print fails closed.
const auctions = {
  HKD: { full: "16:08:00", half: "12:08:00", days: ["0216 1224 1231", "0205 1224 1231", ""] },
  AUD: { full: "16:10:00", half: "14:10:00", days: ["1224 1231", "1224 1231", ""] },
};
export function closingAuction(currency:keyof typeof auctions, day:string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("Not a calendar date "+day);
  const {full,half,days}=auctions[currency], dates=days[Number(day.slice(0,4))-2026];
  if(dates===undefined) throw Error("Unreviewed foreign calendar year "+day);
  return dates.split(" ").filter(Boolean).includes(day.slice(5).replace("-","")) ? half : full;
}

export type Closures = Partial<Record<keyof typeof calendars, {session:string;previous:string;reference:string}>>;
export function foreignClosures(session:string):Closures {
  const result:Closures={};
  for(const currency of ["HKD","AUD"] as const) {
    const closed=(day:string)=>{
      const dates=calendars[currency][Number(day.slice(0,4))-2026];
      if(!dates) throw Error("Unreviewed foreign calendar year "+day);
      return [0,6].includes(new Date(day).getUTCDay()) || dates.split(" ").includes(day.slice(5).replace("-",""));
    };
    if(!closed(session)) continue;
    let previous=shift(session,-1);
    while(closed(previous)) previous=shift(previous,-1);
    const venue=currency==="HKD"?"HKEX":"ASX";
    result[currency]={session,previous,reference:venue+" cash market holiday "+session+
      (session.startsWith("2028")?" provisional":"")};
  }
  return result;
}
