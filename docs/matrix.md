# Compare saved pilot batches

Use Node 24 with a stable private suite checkout and two to 32 nonempty [pilot](pilot.md) batch directories. This reads local files only. For example, to compare two runs of the same model-comparison plan:

```sh
node src/matrix.ts "$SUITE" order-cancellation-model-comparison "$LLAMA_BATCH" "$OLLAMA_BATCH"
```

The command writes one JSON value to stdout. Invalid input produces only `Matrix failed` on stderr and exit status 1. The equivalent synchronous API throws that generic error:

```ts
import { providerMatrix } from "./src/matrix.ts";

const result = providerMatrix([suite, "order-cancellation", first, second]);
```

## Compatibility

Choose one experiment: `order-cancellation`, `order-cancellation-model-comparison` or `order-cancellation-persona-comparison`. Smoke is excluded. Each `run-*/run.json` must match the same suite revision and reviewed position, including the 20-step, 180-second budget. Replay evaluates the saved evidence again. Unknown assertion digests yield unverified outcomes even for error stops. A batch can omit positions but cannot repeat them. Attempt UUIDs must be unique across all inputs, including copies.

Each batch declares one provider, instruction revision and model revision. Local model revisions are 40 or 64 lowercase hex digits. Each observed local model slot has one temperature (0–2, up to three decimal places), distinct across slots. Mock uses `mock-v1` and no temperature. Across batches, providers, revisions and settings may differ. Verify the declared weights, server, harness, fixture and environment independently. Files cannot authenticate those claims or detect rewritten identities. Keep inputs stationary during replay.

Arguments are limited to 4096 characters each. Report file checks apply: no symlink components, at most 128 files per suite input directory, at most one attempt directory per planned position, and regular input files up to 65536 bytes each. Attempt durations must be whole milliseconds from 0 to 360000; the extra timeout interval allows for teardown. Invalid inputs reject the entire comparison.

## Reading version 1

`experiment_id` and `suite_revision` identify the plan. `groups` pools personas and repetitions by `provider`, `model_revision`, `model` (slot) and `configuration`. Original batches retain `llama`, `ollama` and `mock`; opt-in batches use `llama-v2` or `ollama-v2` and carry the `-v2-t<temperature>` setting. Instruction revisions stay separate even if the model digest and temperature match. A missing repetition inherits its slot's setting from the same batch. A wholly absent local slot has null configuration and keeps the batch's provider label; another batch cannot fill that gap.

- `outcomes` partitions `planned`, including absent runs. `stops` counts observed tester stops. `friction` counts tester `blocked` stops independently of evaluated blockers. `missing_observations` includes absences and incomplete captures.
- `attempt_duration_ms` covers every attempted position, including infrastructure failures. This measures elapsed time around the whole session including browser work and cleanup. The pilot records no model-only latency.
- `tokens.source` distinguishes provider counters from synthetic mock decisions. `complete` requires both cumulative input and output counters and a finish, blocked or step-limit stop. `partial` includes one-sided readings and interrupted or error stops, even with both numbers present. Recorded zeros on interruptions cannot establish zero inference. `missing` counts attempts with neither counter; absent slots have no reading.
- Each statistic gives `count`, `total` and arithmetic `mean` over available values only. Empty totals and means are null. For example, with two attempted positions lasting 100 and 300 ms, one complete 60/4 token pair and one interrupted input of 10, duration averages 200 ms over two attempts. Complete input averages 60 over one; partial input averages 10 over one and partial output has count zero.

Counters must be nonnegative safe integers consistent with possible decisions: one input and output per mock decision, at least one of each per counted local call. Each local call allows up to 32 output tokens. Its input ceiling is the smaller of 4064 and the serialized request length in UTF-8 bytes plus 768. The request contains the brief, current state and at most four previous action and state pairs. Unrelated fields in saved steps do not increase that ceiling. The tester checks the 8000-token budget after charging each response. Only a final `token-limit` charge can exceed it, by at most the adapter's 768-token prompt allowance. Such readings remain partial.

A token stop before a request has no extra charge. A charged final request must take the total above 8000. A browser action error after a successful capture requires a charged decision, while a lost capture does not add a call. A one-sided reading is valid only if the missing counter could satisfy the bounds. These are aggregate checks; individual requests and lost counts cannot be reconstructed. Tokenizers and workloads can differ. `cost` stays null. These descriptive figures support no pricing, throughput or causal conclusions.

Provider errors and invalid usage require enough budget after the recorded charges to reserve the next request and at least one output token. Mock decisions always finish on their third charge.

## Example replay

Replaying the two [local pilot](pilot.md) batches with the same Qwen artifact and `order-cancellation` plan yielded these totals. All four groups had six complete attempts, six evaluated passes and six tester `blocked` stops. The latter two counts overlap.

| Provider  | Slot       | Total session time (ms) | Input tokens | Output tokens |
| --------- | ---------- | ----------------------: | -----------: | ------------: |
| llama.cpp | baseline   |                   23919 |         2602 |            78 |
| llama.cpp | comparison |                   31192 |         3557 |           103 |
| Ollama    | baseline   |                   37416 |         2602 |            78 |
| Ollama    | comparison |                   40398 |         2840 |            95 |

The recordings came from separate sessions with different serving configurations and reload counts. Time includes browser and setup work. These totals cannot isolate provider speed or model quality.
