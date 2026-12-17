// The rule every workflow that calls an AI service follows, the memo lane (memos.yml) and the AI filing reader
// (refresh.yml), checked the same way for both: each API key reaches only the steps that call its service, all in one
// job that runs in its own environment; no step that holds a key holds the GitHub token; a step may learn only whether
// a key is set; and that job's checkout leaves no token on disk for a later step to read.
import { expect } from "vitest";

/** One job of a workflow, from its name to the next job. */
export function jobOf(workflow: string, name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(0);
  const rest = workflow.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/** One named step of a job, from its name to the next step. */
export function stepOf(job: string, name: string): string {
  const start = job.indexOf(`- name: ${name}\n`);
  expect(start, name).toBeGreaterThan(0);
  const rest = job.slice(start);
  const end = rest.slice(1).search(/\n {6}- /);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/** `uses`: each key, and the names of the steps in `job` that may hold it. */
export function expectKeysScoped(workflow: string, job: string, environment: string, uses: Readonly<Record<string, readonly string[]>>) {
  const block = jobOf(workflow, job);
  for (const [secret, names] of Object.entries(uses)) {
    expect(workflow.split(`\${{ secrets.${secret} }}`), secret).toHaveLength(names.length + 1);
    for (const name of names) expect(stepOf(block, name)).toContain(`${secret}: \${{ secrets.${secret} }}`);
  }
  // Any other mention of a key is a step learning whether it is set, and nothing more.
  for (const line of workflow.split("\n").filter(l => /secrets\.[A-Z_]+_API_KEY\b/.test(l)))
    expect(line.trim(), line).toMatch(/^(?:([A-Z_]+_API_KEY): \$\{\{ secrets\.\1 \}\}|HAS_[A-Z]+_KEY: \$\{\{ secrets\.[A-Z_]+_API_KEY != '' \}\})$/);
  // The GitHub token never reaches a step that holds a key.
  for (const step of block.split(/\n {6}- /).slice(1))
    if (/\$\{\{ secrets\.[A-Z_]+_API_KEY \}\}/.test(step)) expect(step).not.toMatch(/GH_TOKEN|GITHUB_TOKEN|github\.token/i);
  expect(workflow.match(/environment:/g)).toHaveLength(1);
  expect(block).toContain(`environment: ${environment}\n`);
  expect(workflow).not.toMatch(/echo .*secrets\.|set -x/);
  for (const checkout of block.split(/\n {6}- /).filter(s => s.startsWith("uses: actions/checkout@")))
    expect(checkout).toContain("persist-credentials: false");
}
