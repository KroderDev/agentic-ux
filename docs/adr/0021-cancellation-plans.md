# 0021. Bind execution and replay to reviewed cancellation plans

Status: Accepted

## Context and options

The suite adds a mock smoke check and two smaller comparisons. Inferring the schedule from saved attempts would hide missing slots. Accepting arbitrary suite plans would allow unreviewed budgets and leave standalone reports without an independent check. Separate schedules in pilot and report could drift.

## Decision

Extend ADRs 0009 and 0012 with one ordered allowlist in `src/cancellation.ts`. The coordinator checks the full selected plan before setup; only mock can run smoke. The tester gets its brief and isolated session. The evaluator retains withheld checks and requires both orders initially pending for success. Replay checks each saved record against the plan. Standalone validation reconstructs expected slots from the experiment and declared revision without trusting the supplied totals. Comparison requires equal experiments as well as equal revisions and compatible providers.

## Consequences

New plans need explicit review. Local temperature slots compare configurations. Existing calls default to the original matrix and valid v1 records need no migration. To roll back, use only the original experiment and retain smaller batches separately for a supporting reader. Verify with `node --test --test-concurrency=1 tests/pilot.test.ts tests/report.test.ts tests/evaluation.test.ts tests/comparison.test.ts`.
