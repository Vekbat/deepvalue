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
