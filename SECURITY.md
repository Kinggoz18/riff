# Security

## Report a problem privately

Please don't report security problems in public issues, pull requests or discussions.

Report them through GitHub's private vulnerability reporting: open [https://github.com/Kinggoz18/riff/security/advisories/new](https://github.com/Kinggoz18/riff/security/advisories/new), or go to the Security tab and choose "Report a vulnerability". Only the maintainer can read the report.

Please include:

- what the problem is and what an attacker could do with it;
- the steps to reproduce it, on the latest `main`;
- the version or commit you tested, and your operating system.

Never include real API keys, tokens, or other people's data in a report. If a secret is involved, revoke it first and describe it in words.

We aim to reply within 7 days and to agree a fix and a disclosure date with you. Please give us a reasonable time to fix the problem before you talk about it in public. We are happy to credit you in the advisory.

## What is in scope

- The Riff app in `apps/web`, and the code in `packages/core`, `packages/local` and `scripts`.
- The local MCP server (`scripts/mcp.mjs`) and its spending rules.
- How Riff stores keys and settings on your computer, and how it runs extensions.
- The install scripts (`install.sh`, `install.ps1`).

Problems in a model provider or a dependency should go to that project. Problems in Riff's online service can be reported here too. If you are not sure, report it here.

## Supported versions

Fixes go into the latest `main`. Older commits and releases get no separate fixes.

## How Riff is meant to be safe

Riff runs on your computer and uses your own provider keys. Keys are saved encrypted in your data folder. Provider extensions with code run in a separate process and stay off until you turn them on. The MCP server only starts paid jobs if you turn that on, and every paid job needs a cost limit and an idempotency key. If you find a way around any of these, please report it.
