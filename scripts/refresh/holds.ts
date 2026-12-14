import { appendFileSync } from "node:fs";

// Only explicit review decisions suppress catch-up. Collection errors and
// interruptions still fail the job, but must leave the next cron eligible.
export class ReviewHold extends Error {}
export function recordHold(error: unknown, output = process.env.GITHUB_OUTPUT) {
  if (error instanceof ReviewHold && output) appendFileSync(output, "result=hold\n");
}
