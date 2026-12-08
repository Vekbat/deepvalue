# Deal extraction: evaluation results

Run on 2026-12-08 with `claude-sonnet-5-5`. 6 announcements, 58 fields.

- **100.0%** of fields correct (58 of 58).
- **0** figures invented: returned although the text does not state them.
- **17 of 17** returned figures were found in the text by the app's own check.

- Each reading took 3 to 5 seconds; the run cost about $0.03 at list prices.

| Announcement | Fields correct | Invented | Figures found in the text | Time |
|---|---|---|---|---|
| activision-microsoft-2022 | 9 of 9 | 0 | 2 of 2 | 3 s |
| vmware-broadcom-2022 | 10 of 10 | 0 | 3 of 3 | 5 s |
| splunk-cisco-2023 | 10 of 10 | 0 | 2 of 2 | 3 s |
| seagen-pfizer-2023 | 9 of 9 | 0 | 2 of 2 | 4 s |
| pioneer-exxon-2023 | 10 of 10 | 0 | 4 of 4 | 5 s |
| hess-chevron-2023 | 10 of 10 | 0 | 4 of 4 | 5 s |

Every field was correct.
