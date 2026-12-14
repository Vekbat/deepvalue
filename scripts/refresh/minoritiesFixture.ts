import { LISTED_SUBSIDIARIES, type MinorityEvidence } from "./minorities";

// Deliberately synthetic observations. Share counts are the Dec 8 saved basis.
// Publication times below are test inputs, not assertions about vendor history.
const inputs = {
  LVS:[10.15512,8093379566], WYNN:[3.837,5239417465], MGM:[9.65,3799703801],
  MPC:[59.11,1013208863], XOM:[123.45,472011797], NWSA:[161.72,130859812],
} as const;
export function minorityFixture(session = "2026-12-18", delayedFx = false): MinorityEvidence {
  return {
    schema:1, provider:"fixture", retrieved:session+"T23:45:00Z",
    observations:LISTED_SUBSIDIARIES.map(s => ({
      parent:s.parent, symbol:s.symbol, currency:s.currency, priceDate:session, price:inputs[s.parent][0],
      actionsReviewedThrough:session,
      shares:[{asOf:s.currency === "USD" ? "2026-09-30" : "2026-06-30", published:"2026-11-01T10:00:00Z", count:inputs[s.parent][1]}],
      ownership:{report:s.report, period:s.period, filed:"2026-08-10T13:00:00Z", quote:s.quote, parentShare:s.parentShare},
    })),
    fx:[
      {pair:"HKDUSD=X", date:session, published:session+(delayedFx ? "T23:30:00Z" : "T21:30:00Z"), close:0.12764015},
      {pair:"AUDUSD=X", date:session, published:session+"T21:30:00Z", close:0.6581234},
    ],
  };
}
