# ADR 0012: Replay pilot evidence against planned slots

Status: Proposed

## Context

The [pilot](0009-local-pilot.md) records attempts independently. A tester may declare a block after a successful cancellation. Interrupted batches may omit entire slots. Comparing only saved attempts or treating stops as verdicts would hide these differences.

## Options

Summarizing saved stops alone is cheap but loses observable outcomes. Adding aggregation to the runner would require new executions. Offline replay needs the matching suite snapshot but can evaluate retained evidence independently and expose missing slots.

## Decision

The coordinator loads one suite, binds saved attempts to its fixed cancellation plan and uses the [held-out evaluator](0010-evaluate-held-out-evidence.md) with that snapshot's assertion digest. Planned slots supply every denominator. Tester blocks, observable outcomes and missing captures are independent signals. Only validated identifiers, counts, timings, stop codes, outcomes and generated evidence references cross into a versioned report. Markdown renders the same checked data.

## Consequences

The operator must preserve batch provenance and stable private inputs. Matching metadata cannot prove authenticity. This checkout-only command and its output validator are separate from v1 input and result schemas. Removing the command needs no migration of saved attempts or packaged consumers. Verify with the [offline replay tests and report checks](../reports.md#verify).
