# ADR 0017: Distribute standalone execution and review skills

Status: Accepted

## Context

Issue #16 needs reusable execution and independent verification instructions for coding agents. The engine already has distinct tester, orchestration and evaluator boundaries. The packaged CLI does not expose the checkout-only operations needed to run a pilot or compare evidence.

## Decision

Distribute two local-copy text directories: a mock-run skill with a minimal synthetic suite, and a separate evidence-review and verification skill. Require a trusted explicit source-engine path at the reviewed commit, and record compatibility and installation review in [Execution and review skills](../execution-skills.md). The skill source revision is reviewed and pinned separately from the engine revision. An operator approves and collects; a limited tester acts; the evaluator and reviewer use withheld checks and private evidence. Orca may coordinate people or agents but is outside the execution contract.

Extending the packaged CLI, bundling an engine or suite catalog, or auto-installing from a remote skill registry would impose a larger runtime, compatibility and trust commitment for the same guidance. A single broad skill would also make it easier to pass the reviewer context to a tester. Two text packages keep the scope and dependencies visible.

## Consequences

No engine, evidence or CLI contract changes. The v1 comparison decision remains governed by [ADR 0015](0015-offline-comparison.md); the mock example is not a grading suite. Operators must provision the engine and browser and verify both revisions independently. Compatibility expansion requires a new review and a fresh external-project test through the real CLIs. Roll back by using the previous reviewed text and engine pair without mixing the contents or reinterpreting old evidence under new conditions. This decision grants no license.
