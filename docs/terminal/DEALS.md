# Deal book · evidence and reconciliation

The Dec 11, 2026 snapshot contains 292 announced transactions. The outcome register identifies **287 completions and five terminations**. It has no documented pending deals. A new announcement with no register entry remains unverified. The newest bid is dated Aug 25, 2025. The coverage is a selected set of US-listed targets with filed financials, so these counts cannot estimate the market-wide closing rate.

## Reproduce the audit

From the isolated checkout on Node 24, run the following keyless checks.

```sh
DATA_MODE=demo node --import tsx scripts/check/deals.ts
DATA_MODE=demo node --import tsx scripts/check/deals.ts --rows
DATA_MODE=demo node --import tsx scripts/check/deals.ts --id=lib-0000084748-2021-11-02
DATA_MODE=demo npm test -- tests/terminalDeals.test.ts tests/terminalDealEvidence.test.ts tests/terminalFinancialAudit.test.ts tests/terminal.test.ts
```

The first command counts joins, validates source hosts and event chronology, independently reconciles every equity and enterprise value, and computes the two Chemicals medians without calling the production statistics code. The second emits a JSON line per record including both URLs before the summary. The third selects one record for review. Offline checks validate the saved data and arithmetic. They do not re-read the webpages.

For a separate source recheck, set an authorized SEC contact in the process environment and add `--edgar` to a command above. This optional path uses the project's rate-limited EDGAR client to look for the target, buyer and a date near event language in both original and outcome records. It sends no requests to release hosts, never saves changes to the register and never certifies a deal from a text match. It may use a one-day cache. Date offsets refer to normalized text with punctuation, markup and spaces removed. Review any misses, including aliases or split dates, in the linked document. The full live EDGAR script was not run. Source review used public web retrieval without credentials.

## Reading the sample

The two sample buttons compare all announcements with the subset that has verified completions. Each shows its own usable observations and exclusions. Select a deal for the original terms, subsequent outcome and links. The enterprise value bridge adds positive net debt and other claims or deducts net cash. Negative EBITDA retains its sign and the multiple is excluded.

Use **Select results** to add the visible deals to a group. Check the count of picks outside the filters before saving. **Remove group** asks for confirmation and removes only that browser’s named set. Excel freezes the selected cohort, with separate sheets for the two samples, exclusions and source information.

## How outcomes were determined

1. Start with [the announcement records](../../src/data/precedents/library.json). The join key includes both the target CIK and announcement date. Read the announcement or tender materials for the target, buyer, date, offer and agreement. The same target can have multiple bidders or ownership cycles.
2. Search EDGAR for that target and buyer after announcement. Inspect the filing body, prioritizing the introductory note, Item 2.01 and changes in control. Check for a merger becoming effective, a surviving subsidiary, an acquisition actually closing or a termination notice. When the buyer uses a merger subsidiary, reconcile the parties and original agreement with the announcement. Use acquirer filings, financial statement notes, subsequent registration statements and issuer or sponsor releases where necessary.
3. Search and text extraction accelerated the review. The date of a vote, a tender expiration, the earliest event on an 8-K cover, an expected closing date and a delisting request in isolation are insufficient. Recheck conflicting dates in the substantive text. For instance, [NextGen's Form 4](https://www.sec.gov/Archives/edgar/data/708818/000095017023063054/xslF345X05/ownership.xml) identifies Nov 9, 2023 as the effective date, a day before the press release. [Welbilt's 8-K](https://www.sec.gov/Archives/edgar/data/1650962/000121390022042657/ea163509-8k_welbilt.htm) establishes July 28, 2022. Dates use the US event date for US-listed targets.
4. Store the outcome and link by announcement ID in [the exception and Chemicals register](../../src/terminal/outcomes.ts) and [the remaining completion records](../../src/terminal/completions.ts). Every deal has a distinct outcome URL. Of 288 EDGAR links, 271 sit under the target CIK and 17 under another filing entity such as the acquirer. Four direct releases cover [Kraton](https://kraton.com/newsroom/kraton-corporation-completes-merger-with-dl-chemical/), [Lydall](https://clearlake.com/news/clearlake-capital-backed-unifrax-completes-acquisition-of-lydall/), [Advanced Disposal](https://investors.wm.com/news-releases/news-release-details/waste-management-completes-46-billion-acquisition-advanced/) and [Integrated Device Technology](https://www.renesas.com/en/about/press-room/renesas-completes-acquisition-integrated-device-technology-0).
5. Keep the terms as announced even when consideration changed. In particular, Squarespace and Acacia closed on amended agreements. The completed sample measures the initial terms of eventually completed bids. It should never be labeled final prices paid. The legacy company model has its own editable precedent set. Filtering here leaves it intact.

### Exceptions worth inspecting

- Lydall's sponsor confirmed completion by Oct 8, 2021. The exact effective date was not established. It counts in the completed sample. The closing-date filters exclude it, and its workbook event date is blank with a separate reporting date. This leaves 286 dated completions.
- [BGC took control of GFI](https://www.sec.gov/Archives/edgar/data/1094831/000119312515076835/d884275d8k.htm) through the $6.10 tender closing on Feb 26, 2015. This event is separate from the later purchase of remaining shares.
- [TEGNA terminated its Standard General deal](https://www.sec.gov/Archives/edgar/data/39899/000119312523154226/d498365d8k.htm) on May 22, 2023. [Nexstar subsequently reported its own closing](https://www.sec.gov/Archives/edgar/data/1142417/000114241726000004/nxst-20260319.htm) on Mar 19, 2026. The event log does not resolve subsequent legal disputes or certify current ownership.
- [Tapestry and Capri](https://www.sec.gov/Archives/edgar/data/1530721/000153072126000012/cpri-20251227.htm) agreed to immediate termination on Nov 13, 2024. [Kroger's account](https://www.sec.gov/Archives/edgar/data/56873/000155837024016233/R19.htm) dates its notice to Dec 11, 2024 and disputes the effectiveness of Albertsons' notice the day before. [Akorn](https://www.sec.gov/Archives/edgar/data/3116/000162828019002359/akorn10k12312018.htm) reports the Apr 22, 2018 termination notice and later judicial ruling.
- Buyer type is an analyst classification for 282 deals. The 184 office locations are principal executive office states on target filings, not revenue exposures or incorporation states. Seven records include financing notes tied to the linked filings. Missing fields remain unavailable. The linked documents are external and could move. No proprietary document copies or personal research are bundled.

## Chemicals · announcement terms

| Target | Outcome and evidence | EV / EBITDA | One-day premium |
| --- | --- | ---: | ---: |
| GCP Applied | [Closed Sep 27, 2022](https://www.sec.gov/Archives/edgar/data/1644440/000119312522251962/d380867d8k.htm) | 14.99x | 37.00% |
| Rogers | [Terminated Nov 1, 2022](https://www.sec.gov/Archives/edgar/data/84748/000008474822000037/rog-20221101.htm) | 25.20x | 33.00% |
| Kraton | [Closed Mar 15, 2022](https://kraton.com/newsroom/kraton-corporation-completes-merger-with-dl-chemical/) | 11.64x | — |
| Ferro | [Closed Apr 21, 2022](https://www.sec.gov/Archives/edgar/data/35214/000119312522113039/d708456d8k.htm) | — | 25.10% |
| Schulman | [Closed Aug 21, 2018](https://www.sec.gov/Archives/edgar/data/1489393/000119312518254058/d598622d8k.htm) | 12.20x | — |
| Valspar | [Closed Jun 1, 2017](https://www.sec.gov/Archives/edgar/data/89800/000008980018000004/R10.htm) | 15.30x | — |
| Rockwood | [Closed Jan 12, 2015](https://www.sec.gov/Archives/edgar/data/915913/000091591316000041/R9.htm) | 17.39x | 15.00% |

Across seven bids the median is **15.15x** from six eligible multiples and **29.05%** from four premiums. Removing Rogers leaves six deals, **14.99x** from five multiples and **25.10%** from three premiums. Both medians use unrounded inputs. In the closed sample GCP is the middle multiple and Ferro supplies the middle premium. Rates fall by 3.95 percentage points. A ratio requires positive numerator and denominator. EV / EBITDA above 35x is excluded. Three usable observations are required for each displayed median.

All 292 enterprise values reconcile to announced equity plus claims within $0.1m. Fifty-two have a nonzero rounding residual. Equity, claims and enterprise value are independently rounded to $0.1m, so the sum of the first two rounded figures can differ from the rounded total by one displayed unit. Equity reconciles to price per share times millions of diluted shares within $0.05m plus 0.005 million shares times the offer price. These are presentation tolerances, with only a tiny binary floating-point allowance. No golden outputs changed.

## Independent monitor arithmetic

The companion audit test recomputes all five APD scenarios from saved, unrounded peer prices, shares, claims and EBITDA. IFF is excluded for inconsistent reporting periods. The four-peer median rises from 19.6514x to 20.0841x when LIN is omitted. Multiplying by $4,697.1m, subtracting $13,841.9m and dividing by 222.693409m shares gives $352.34 and $361.46 against the $310.55 close. Removing Linde is a sensitivity exercise. It is the closest industrial gas peer. The numerical comparisons allow less than half a unit in the eighth decimal of a multiple and sixth decimal of a share price to accommodate floating-point order.

PPG uses ($122.79 × 220.9m + $5,771m) ÷ $2,796m = 11.77x. FY25 revenue of $15,875m over $15,845m in FY24 implies 0.19% growth. Counting saved screen rows independently gives 131 of 386 positive operating-company pairs strictly straddling their close, including 31 flagged names. This is a count of model comparisons at displayed cents. The model now limits all 531 weekly beta records to completed weeks through the Dec 8, 2026 close. The index list was collected Dec 9. The aggregate snapshot cannot represent information available exclusively on the close date.
