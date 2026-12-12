<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN deepvalue-checks -->
## DeepValue engineering

- Work on a separate branch or isolated worktree. Record the base revision and define the checks that prove the requested change works. Keep edits within scope. Continue through routine failures and complete independent checks when one is blocked.
- Use Node 24 and saved data (`DATA_MODE=demo`) for routine work. Keep credentials out of worktrees, logs, recordings and exports. Preserve the keyless demo and the app's existing AI provider. Ask before spending API credits, merging into main, deleting data or expanding permissions.
- Trace financial figures to a filing and tag, a dated quote, a formula or an explicit assumption. Label estimates and unavailable inputs. Never invent values or silently treat missing data as zero. Preserve units, currencies, periods and signs across screens and exports.
- For changes to financial logic, reproduce the original issue and add a regression case. Independently calculate expected values on representative saved issuers, including a relevant edge case. Check applicable identities such as balance sheet balance, cash movement, enterprise-to-equity bridge and LBO sources and uses. Explain any tolerance. Do not refresh golden files to make a failure disappear.
- Keep model-generated claims tied to evidence and validate structured outputs in code. Exercise missing-source and invalid-output paths with fixtures. For workbook changes, reconcile formulas and cached outputs with the app under identical assumptions. Report whether Excel recalculation was verified.
- For UI changes, follow the existing product and design guidance. Exercise the changed workflow on desktop and mobile widths, including keyboard interaction and relevant empty or error states. Inspect rendered output. Use supplied recordings to check motion or reproduce issues when supported.
- Run focused tests while iterating. For application changes run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. Report the revision, commands, outcomes and any unverified behavior. For instructions-only edits check the diff, configuration and referenced commands.

## DeepValue production releases

- Codex is the lead coding agent for this project. Own implementation, testing, deployment and verification. No Claude Code handoff is needed. Preserve the app's Anthropic integration.
- Unless the user requests otherwise, publish completed, verified application changes to the existing DeepValue production project on Vercel. The user authorizes pushing the reviewed implementation branch to Vekbat/deepvalue and deploying it to https://deepvalue-app.vercel.app without another routine confirmation.
- Check the current production revision before releasing. Preserve newer work and keep private files out of Git. Promote the tested branch deployment through Vercel when working outside main. Preserve preview authentication and the existing public domain.
- Verify the public homepage, /terminal and affected workflows without a signed-in session. Report the public link, deployed revision and any outstanding failure. If a release fails, diagnose it and preserve the last working production version.
<!-- END deepvalue-checks -->
