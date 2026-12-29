# 0033. Rank findings from verified diagnosis

Status: Accepted

## Context

[Issue #72](https://github.com/KroderDev/agentic-ux/issues/72) needs repeatable triage across cancellation attempts. Outcome totals hide intermediate changes and tester stop discrepancies. Reading raw attempts again would add a second validation path and expose private data. Immediate outcomes cannot establish persistence.

## Decision

The custodian derives a [version 1 ranked report](../findings.md) from one verified diagnosis, following [ADR 0026](0026-offline-stop-diagnosis.md) and [ADR 0031](0031-required-cancellation-reload.md). Replay owns verdicts. Findings identify observable transitions, blockers, stop discrepancies and gaps using plan positions and observation references. A fixed severity order puts changes to the wrong order first. Distinct supporting slots determine confidence; missing slots remain in denominators. Markdown renders the same result without reopening evidence. Neither format enters tester sessions or reviewer packets.

## Consequences and verification

This additive view requires no artifact migration. It excludes legacy batches and cannot authenticate local files or explain intent. Roll back by using diagnosis alone. Run `node --test --test-concurrency=1 tests/findings.test.ts` to check policy rejection, partial plans, retries, ranking, deterministic rendering and privacy on synthetic data.
