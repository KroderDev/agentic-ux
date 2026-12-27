# 0011. Verify five reference scenarios with scripted controls

Status: Accepted

## Context and options

The cancellation experiment does not cover search, validation, navigation or account preferences. Extending the model action set to exercise fixtures would couple target verification to provider behavior. Reading server state would miss broken links, feedback and persistence visible to a shopper. Use separate scripted browser controls instead.

## Decision

The checkout coordinator selects variants and owns comparisons. The shop owns state per authenticated session (ADR 0006). The browser adapter (ADR 0005) exposes two exact visible textboxes to probes alongside the existing UI, outside the restricted tester interface (ADR 0008). Probes see no variant or assertions. They record bounded symbols from visible pages and inputs, never arbitrary text. The coordinator links observations by run and step and retains private reports.

The independent evaluator from ADR 0010 still grades cancellation before the coordinator attaches the matrix revision. The other checks interpret complete sequences of observed states. Unrecognized sequences remain unverified. A demonstrated failure can coexist with missing checks; report those gaps outside the v1 result. The matrix revision is SHA-256 of compact JSON containing sorted `[relative path, SHA-256 of file bytes]` pairs for the five scenarios and five assertion files. Require a reviewed revision for verdicts across all ten runs.

## Consequences and verification

Exact page recognition sacrifices tolerance for UI changes to avoid silent passes on incomplete evidence. Review changes against the suite before accepting a new digest or page sequence. No migration or packaged command changes are needed. Run `pnpm check` for self-contained browser, isolation and stale-input tests and the [matrix command](../reference-matrix.md) against the reviewed suite for actual control outcomes. These runs are separate from provider experiments.
