# 0025. Expose operations through the installed CLI

Status: Accepted

## Context

The installed CLI could plan a v1 suite, but execution and analysis required a source checkout. Consumers need the same independent evaluation and evidence boundaries outside the checkout. This extends ADRs 0002, 0004, 0009 and 0021.

## Options and decision

Keeping separate checkout scripts minimizes package size but splits the user workflow. Installing browsers automatically introduces network and platform side effects even for offline readers. Instead, ship one positional [CLI](../cli.md), an explicit allowlist of its compiled modules and v1 schemas, and the existing pinned Playwright runtime. Operators install matching Chromium separately for browser commands. This increases the dependency footprint but keeps installation script-free and analysis browser-free.

The CLI owns argument validation, fresh output layout and exit status. The pilot owns isolated sessions and private attempts. The existing replay evaluator reads those attempts and the suite to produce JSON and Markdown; the HTML renderer consumes report JSON. Matrix analysis and the loopback app check retain their own validation. No user code is loaded. Local models require an explicit mode and settings. A completed evaluation is distinct from a successful UX outcome; live infrastructure errors fail the command even when evidence was saved.

## Consequences

Existing planning commands, checkout entry points and v1 files require no migration. Reinstalling the prior tarball restores the planning-only CLI. Verify process behavior with `node --test tests/cli.test.ts` and package completeness with `pnpm smoke`, including missing Chromium, mock execution and offline replay in a temporary consumer. Update the package allowlist when runtime imports change.
