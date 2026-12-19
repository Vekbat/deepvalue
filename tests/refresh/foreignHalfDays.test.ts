import { expect, it } from "vitest";
import { shift } from "@/data/reference/exchangeCalendar";
import { observation } from "../../scripts/refresh/liveInputs";
import { closingAuction, foreignClosures } from "../../scripts/refresh/foreignCalendar";

// Built from the public Yahoo daily charts read on 2026-12-20. On 2026-12-18, 1928.HK, 1128.HK and 2282.HK carried
// meta.regularMarketTime 16:08:42 HKT, the Closing Auction Session's random close, beside 09:30 daily bars. REA.AX
// repeated its 10:00 AEDT bar at the 16:10:08 CSPA print (duplicateBars.test.ts). The December 2026 half days have
// not traded yet, so these charts move the same pattern to each half day's close: HKEX's random close from 12:08 and
// the ASX CSPA from 14:10:00 (notice 1245.26.10).
type Currency = "AUD" | "HKD";
const symbol = { AUD: "REA.AX", HKD: "1928.HK" } as const;
const zone = { AUD: "Australia/Sydney", HKD: "Asia/Hong_Kong" } as const;
const offset = { AUD: "+11:00", HKD: "+08:00" } as const; // AEDT and HKT in December and January
const open = { AUD: "10:00:00", HKD: "09:30:00" } as const;
// The prior day's close, the session's close at Yahoo's single precision and the quote metadata.
const price = { AUD: [158.27999877929688, 159.88999938964844, 159.89], HKD: [9.619999885559082, 9.694999694824219, 9.695] } as const;

// The prior day's bar, the session's daily bar and its repeat at `print` local time, stamped meta.regularMarketTime.
function feed(currency: Currency, date: string, print: string, close: number = price[currency][1]) {
  const at = (day: string, time: string) => Date.parse(day + "T" + time + offset[currency]) / 1000;
  const timestamp = [at(shift(date, -1), open[currency]), at(date, open[currency]), at(date, print)];
  return { chart: { error: null, result: [{
    meta: { symbol: symbol[currency], currency, exchangeTimezoneName: zone[currency], dataGranularity: "1d",
      regularMarketTime: timestamp[2], regularMarketPrice: price[currency][2] },
    timestamp, indicators: { quote: [{ close: [price[currency][0], close, close] }] },
  }] } };
}
const previous: Record<string, string> = { "2026-12-18": "2026-12-11", "2026-12-24": "2026-12-18", "2026-12-31": "2026-12-24" };
const read = (currency: Currency, date: string, raw: ReturnType<typeof feed>, session = date) =>
  observation(raw, symbol[currency], currency, session, previous[session] ?? shift(session, -7));
const merged = (currency: Currency, date: string) => {
  const raw = feed(currency, date, open[currency]), r = raw.chart.result[0];
  r.timestamp.pop();
  r.indicators.quote[0].close.pop();
  Object.assign(r.meta, { regularMarketTime: r.timestamp[1] });
  return read(currency, date, raw);
};
const ambiguous = (currency: Currency) => symbol[currency] + " missing or ambiguous close";

it.each(["2026-12-24", "2026-12-31"])("accepts the settled half-day closing print on %s for REA.AX and 1928.HK", date => {
  expect(foreignClosures(date)).toEqual({});
  for (const [currency, prints] of [["AUD", ["14:10:08", "14:10:00", "14:10:30", "14:15:00"]], ["HKD", ["12:08:42", "12:08:00", "12:10:00"]]] as const) {
    const single = merged(currency, date);
    expect(single).toEqual({ price: price[currency][1], at: Date.parse(date + "T" + open[currency] + offset[currency]),
      priceDate: date, closure: null });
    // The CSPA match, the HKEX random close anywhere in its window and an ASX Post Close trade at the CSPA price.
    for (const print of prints) expect(read(currency, date, feed(currency, date, print))).toEqual(single);
  }
});

it.each(["2026-12-24", "2026-12-31"])("still rejects a half-day repeat before the closing auction on %s", date => {
  // ASX pre-CSPA from 14:00 and continuous trading before it. HKEX order input from 12:00 and the morning session.
  for (const [currency, prints] of [["AUD", ["14:09:59", "14:00:00", "13:59:00", "12:00:00"]], ["HKD", ["12:07:59", "12:00:00", "11:59:00"]]] as const)
    for (const print of prints) expect(() => read(currency, date, feed(currency, date, print))).toThrow(ambiguous(currency));
  // The settled time alone is not enough.
  expect(() => read("AUD", date, feed("AUD", date, "14:10:08", 159))).toThrow(ambiguous("AUD"));
  expect(() => read("HKD", date, feed("HKD", date, "12:08:42", 9.6))).toThrow(ambiguous("HKD"));
});

it("keeps the full-day closing auction on a normal day and no longer admits the pre-auction window", () => {
  const date = "2026-12-18";
  expect(read("AUD", date, feed("AUD", date, "16:10:08"))).toEqual(merged("AUD", date));
  expect(read("HKD", date, feed("HKD", date, "16:08:42"))).toEqual(merged("HKD", date));
  // A half-day close time on a full day is a mid-session print.
  expect(() => read("AUD", date, feed("AUD", date, "14:10:08"))).toThrow(ambiguous("AUD"));
  expect(() => read("HKD", date, feed("HKD", date, "12:08:42"))).toThrow(ambiguous("HKD"));
  // Review nit: 16:00 also admitted ASX pre-CSPA and HKEX order input, when nothing matches.
  for (const print of ["16:00:00", "16:09:59"]) expect(() => read("AUD", date, feed("AUD", date, print))).toThrow(ambiguous("AUD"));
  for (const print of ["16:00:00", "16:07:59"]) expect(() => read("HKD", date, feed("HKD", date, print))).toThrow(ambiguous("HKD"));
});

it("lists only exchange-published half days, each an open weekday, and fails closed on unconfirmed 2028 ones", () => {
  const half = {
    HKD: ["2026-02-16", "2026-12-24", "2026-12-31", "2027-02-05", "2027-12-24", "2027-12-31"],
    AUD: ["2026-12-24", "2026-12-31", "2027-12-24", "2027-12-31"],
  } as const;
  for (const currency of ["HKD", "AUD"] as const) {
    const [full, short] = currency === "HKD" ? ["16:08:00", "12:08:00"] : ["16:10:00", "14:10:00"];
    for (const day of half[currency]) {
      expect(closingAuction(currency, day)).toBe(short);
      expect([1, 2, 3, 4, 5]).toContain(new Date(day).getUTCDay());
      expect(foreignClosures(day)[currency]).toBeUndefined();
    }
    for (const day of ["2026-12-18", "2026-12-23", "2027-01-04", "2027-12-30"]) expect(closingAuction(currency, day)).toBe(full);
    // Neither exchange has published 2028 half days. The last business days before Christmas and of the year would be
    // 22 and 29 December 2028. They keep the full-day time until confirmed.
    for (const day of ["2028-12-22", "2028-12-29"]) expect(closingAuction(currency, day)).toBe(full);
    expect(() => closingAuction(currency, "2029-12-24")).toThrow(/Unreviewed/);
  }
  // ASX has no early close on HKEX's Lunar New Year's Eve.
  expect(closingAuction("AUD", "2027-02-05")).toBe("16:10:00");
  // HKEX has yet to publish 2028. Lunar New Year's Eve, 2028-01-25, is the provisional calendar's last HKEX trading day
  // before the 2028-01-28 weekly session. It keeps the full-day time, so a half-day repeat fails closed.
  expect(closingAuction("HKD", "2028-01-25")).toBe("16:08:00");
  expect(foreignClosures("2028-01-28").HKD?.previous).toBe("2028-01-25");
  expect(() => read("HKD", "2028-01-25", feed("HKD", "2028-01-25", "12:08:42"), "2028-01-28")).toThrow(ambiguous("HKD"));
  expect(read("HKD", "2028-01-25", feed("HKD", "2028-01-25", "16:08:42"), "2028-01-28")).toMatchObject({ priceDate: "2028-01-25",
    price: price.HKD[1], closure: expect.stringContaining("provisional") });
});

it("refuses a closing-auction lookup that is not a calendar date", () => {
  for (const day of ["2028", "2026-12", "2026-1224", ""]) {
    expect(() => closingAuction("HKD", day)).toThrow(/Not a calendar date/);
    expect(() => closingAuction("AUD", day)).toThrow(/Not a calendar date/);
  }
  expect(closingAuction("HKD", "2028-01-25")).toBe("16:08:00");
  expect(closingAuction("AUD", "2028-12-22")).toBe("16:10:00");
  expect(closingAuction("HKD", "2026-12-24")).toBe("12:08:00");
});
