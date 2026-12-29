# Compare two verified cancellation batches

From a checkout with Node.js 24 and dependencies installed, run:

```sh
node src/capacities.ts <suite> <experiment> <left-batch> <right-batch>
```

Use private batch directories containing `run-*/run.json`. The command replays both offline and prints one deterministic JSON object. On invalid input it exits 1 with `Capacity comparison failed` on stderr. The synchronous `compareCapacities(args: string[])` export takes the same four arguments and returns the object or throws that error.

Use one reviewed non-smoke cancellation experiment and suite revision. Both batches must use [required reload](adr/0031-required-cancellation-reload.md), the same local provider and instruction version, and distinct model revisions in the same format (both 40 or both 64 lowercase hex characters). Each planned model slot needs at least one attempt per batch to establish its temperature. Temperatures must match across batches for each slot. Duplicate attempt IDs, immediate or mock attempts and invalid evidence or counters fail the comparison, even outside matched pairs.

## Read version 1

- `planned` counts positions per side. `slots` lists every persona, model slot and repetition in plan order with its temperature. A `null` side means absent. `left` and `right` summaries include unmatched attempts. Divide each side's `outcomes.pass` by `planned` for planned success coverage.
- `matched` counts positions with both attempts, including faults. The four `paired` pass categories partition that denominator. For example, right-side matched passes are `both_pass + right_only_pass`. `outcome_changes` and `stop_changes` count differences independently. With zero matches there is no paired estimate.
- Replay determines the outcome. `finish_without_pass` and `blocked_on_pass` compare tester stops to that outcome. A reload can contradict the tester. `confirmations` counts tester, coordinator and no check among attempts; `fault` overlaps coordinator checks with no returned observation. A source alone does not imply success. `missing_observations` includes absent attempts, incomplete tester observations and failed coordinator reads. Check `unverified` and `confirmation` for missing persistence evidence.
- `duration_ms` sums elapsed attempt times, including browser and confirmation work, across attempts per side or matches under `paired`. It is neither batch wall time nor isolated inference latency.
- `tokens` separates complete counters (`finish`, `blocked`, `step-limit`) from partial recorded usage on other stops. Both numeric counters are required even for interrupted attempts. `paired.tokens.count` includes only pairs with two complete readings. Each total with a zero count is an empty sum. A coordinator reload adds no model tokens.
- `token-limit` requires either a charged decision that exceeded the 8,000-token budget or too little remaining budget for the next serialized request (in bytes) plus one output token.
- Replay bounds cumulative local input by summing each charged request's UTF-8 JSON byte length plus 768, capped at 4,064 per call. Each request uses the brief, the state visible before that decision and up to four preceding steps. Output is limited to 32 tokens per call. These conservative bounds cannot establish exact tokenization. Synthetic budget tests use longer histories because two short actions and a final call cannot account for nearly 8,000 tokens in the test fixture.

Keep raw evidence private. The projection omits attempt IDs, paths, prompts and free text. Revisions identify recorded settings; they cannot authenticate files, establish model size or prove what a server loaded. Record provenance and runtime conditions separately. Tokenizers and hardware can differ. These descriptive counts establish neither cost, statistical significance nor a causal effect of capacity. See [ADR 0034](adr/0034-matched-capacities.md).

## Matched local exercise

Both models completed all 12 cancellations with a verified reload. Their stopping behavior differed on **every pair**. The smaller model declared completion and the coordinator checked persistence. The larger model reloaded the page itself but reached the 20-step limit on every attempt. A pass measures the observed task outcome, not whether the tester stopped efficiently.

| Qwen2.5 Instruct Q4_K_M | Passes | Tester / coordinator confirmations | `finish` / `step-limit` | Input / output tokens | Total attempt time |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.5B | 12/12 | 0 / 12 | 12 / 0 | 6,404 / 188 | 69,608 ms |
| 1.5B | 12/12 | 12 / 0 | 0 / 12 | 74,660 / 1,452 | 1,228,419 ms |

All 12 pairs had complete counters and no observation gaps. The different action counts affect both time and token use. This was one synthetic task in a fixed model order. Machine load and sampling may vary. No independent human ratings were supplied.

To repeat the exercise, use the [verified pilot code](https://github.com/KroderDev/agentic-ux/commit/b49444306cfaa8b4a590ab9a56e893d0992aaab3) and [suite snapshot](https://github.com/KroderDev/ux-test-suite/commit/eaa319f3045102fd644ee16c78b31ec2ea2ee2fd). Use the `order-cancellation` plan, three personas, two temperatures (0 and 0.6) and two repetitions per cell. Keep the 20-step, 180-second and 8,000-token budgets. Use one verified GGUF at a time, smaller first:

- [0.5B](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67): SHA-256 `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db`.
- [1.5B](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/91cad51170dc346986eccefdc2dd33a9da36ead9): SHA-256 `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`.

Serve each with llama.cpp b13733 on IPv4 loopback, one slot, CPU only, four threads, 4,096 context, seed 42, no prompt cache and alias `qwen-pilot`. Use the [local pilot settings](pilot.md) with `PILOT_INSTRUCTIONS=v2`, the matching file digest as `PILOT_REVISION` and separate fresh directories. Collect with `runVerifiedPilot(["llama", suite, batch, "order-cancellation"], process.env)` from `src/pilot.ts`. Stop the server between batches, then run the offline command above on the resulting directories.
