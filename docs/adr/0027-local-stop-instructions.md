# ADR 0027: Version the local pilot's stop instructions

Status: Proposed

## Context and options

[Issue #58](https://github.com/KroderDev/agentic-ux/issues/58) follows pilot runs where the tester reported `blocked` even though the evaluator found task success. Replacing the original prompt in place would make old evidence difficult to distinguish from new evidence. Rewriting tester decisions from observed state would change what the pilot measures and blur the separation between the tester and the evaluator.

## Decision

Opt in with `PILOT_INSTRUCTIONS=v2` for the local adapter. A single system instruction for llama.cpp and native Ollama explains the projected statuses and how to decide from the objective and current visible state. It directs the shopper to finish when the goal is already met, even when a previous control is gone, and to report blocked only when the goal is unmet and progress is impossible. The tester owns its action and stop decisions; the evaluator retains the withheld checks and owns verdicts. The brief, projections, action schema, budgets and usage handling stay as described in [ADR 0009](0009-local-pilot.md) and [ADR 0019](0019-native-ollama.md).

Use `-v2-t<temperature>` in the existing local configuration ID for the revised instruction. Replay checks a homogeneous provider and instruction revision as well as the existing model revision check. The existing report provider field uses `llama-v2` or `ollama-v2` for opt-in batches, so label equality prevents cross-revision pairing in comparison and HTML and keeps matrix aggregation separate under [ADR 0024](0024-provider-matrix.md).

## Consequences and verification

Default or explicit `v1` preserves the original instruction, settings and labels. Saved v1 batches need no migration; use the updated readers for v2 batches. To roll back new runs, unset the opt-in and retain the updated readers for existing v2 evidence. The labels identify declared settings; they do not prove that model weights or other conditions matched or that a model followed the instruction.

Verify both APIs with loopback stubs and verify saved replay, matching-label comparisons, cross-label rejection and matrix separation with synthetic files. See the [pilot guide](../pilot.md) and [matrix guide](../matrix.md).
