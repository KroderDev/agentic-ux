# 0026. Diagnose tester stops with a bounded offline projection

Status: Accepted

## Context

Issue [#57](https://github.com/KroderDev/agentic-ux/issues/57) needs a repeatable way to compare what testers declared with what their saved browser observations support. For example, a tester can declare `blocked` after a successful cancellation. A reload can confirm persistence, but an earlier reload or a final reload without a matching observation does not do that. Rerunning a batch would generate different evidence. Giving reviewers diagnosis data would reveal the very outcomes they are meant to assess independently.

## Decision

The custodian runs `diagnose` against a matching local suite and one saved cancellation batch. Reuse `boundedSuite` and `replayBatch` for the plan, bounds, identity checks, stop codes and verdicts. A dedicated version 1 projection validates individual observation shapes and emits only fixed action and state labels, replayed stops and outcomes, counts, experiment ID and suite revision. It retains valid pieces of partial attempts without reclassifying `unverified` as failure or treating a recorded verdict as evidence. No diagnosis fields cross into the reviewer packet.

The existing report alone can count outcomes but cannot show which observation followed each action. Exporting report rows with raw traces would disclose unnecessary fields and bind users to the storage schema. The smaller projection gives custodians enough evidence to distinguish these cases without a second evaluator or a change to the stored report.

## Consequences

The [version 1 contract](../diagnose.md) is additive. Existing scenarios, artifacts and reports need no migration. A future incompatible diagnosis format needs its own version; reverting this command removes only the diagnostic view. Plan order preserves missing slots but still leaks outcome information, so even this scrubbed output stays with the custodian. The command diagnoses only what was recorded; it does not infer the tester's reasons or establish anything about unobserved actions.

The public API and CLI tests use real replay of synthetic batches to check all four plans, verdict and stop mismatches, reload confirmation, missing or malformed observations, withheld assertion changes, invalid inputs and the exact output shape.
