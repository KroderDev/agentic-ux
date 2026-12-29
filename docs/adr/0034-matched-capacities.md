# 0034. Pair verified attempts by planned cancellation slot

Status: Accepted

## Context and options

Independent batch totals can compare different mixes of shoppers and temperatures. Requiring two complete batches loses evidence about interruptions. Matching only available attempts hides omissions. Immediate results also lack the persistence requirement of [ADR 0031](0031-required-cancellation-reload.md).

## Decision

The offline coordinator replays both private batches against one reviewed plan under required reload. It checks distinct same-format revisions, disjoint attempts and matching provider, instruction version and known temperatures, sharing counter validation with the provider matrix. Replay binds each position to the same persona, model slot and repetition on both sides. Preserve every position in a [version 1 projection](../capacities.md), count matched attempts separately and compare token totals only where both readings are complete. Export bounded categories, revision identifiers and numbers without raw traces or attempt IDs.

## Consequences and verification

Incomplete batches can expose gaps but a wholly missing model slot prevents checking its configuration. Recorded revisions cannot prove capacity or provenance. This additive reader needs no migration; stop using it to roll back. Existing pilots, replay formats and matrix output retain their contracts.

Run `node --test --test-concurrency=1 tests/capacities.test.ts tests/matrix.test.ts` for synthetic comparisons, missing evidence, incompatible inputs, counter bounds and command redaction.
