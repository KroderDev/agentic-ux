# 0024. Compare provider measurements during offline replay

Status: Accepted

## Context and options

The reviewed cancellation plans (ADR 0021) support repeated batches. Existing v1 reports preserve evaluated slots but omit the settings and counters needed to interpret measurements. Extending those reports would change their contract. Reading attempts again after evaluation could mix snapshots or duplicate validation logic.

## Decision

Share one bounded report replay pass. The report module owns plan matching, attempt validation and evaluation. The coordinator-side [matrix](../matrix.md) consumes that same in-memory evidence, validates cross-batch identity and cumulative counter bounds, and emits a separate versioned aggregate. Only reviewed identifiers, normalized settings, counts and statistics cross the output boundary. Unknown configurations and incomplete measurements remain distinguishable. The pilot and tester need no new privileges or instrumentation.

## Consequences

Whole-session times and cumulative token readings can be compared descriptively. Lost counters, model-only timings and actual deployment identity remain unknowable from these files. Inputs must be stable and operators must verify provenance separately. Existing reports and saved attempts need no migration. Roll back by removing the matrix entry point and its replay extension. Verify both contracts with `node --test --test-concurrency=1 tests/matrix.test.ts tests/report.test.ts`.
