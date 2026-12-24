// Which models write and decide a memo, and how hard they think. Owner decisions of Dec 2026: Claude Sonnet 5.6 drafts
// at medium effort; Astra 6.3 reviews at low effort, and that one review decides (docs/memos.md, "Reviewer effort").

export type Effort = "low" | "medium" | "high";
export const DRAFTER_MODEL = "claude-sonnet-5-6";
export const REVIEWER_MODEL = "gpt-6.3-astra";
/** The one effort whose review decides a memo (owner, Dec 21, 2026). No setting changes it. */
export const DECIDING_EFFORT = "low" satisfies Effort;
