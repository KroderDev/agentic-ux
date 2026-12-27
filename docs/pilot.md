# Order-cancellation pilot

After [checkout setup](../README.md#verify-changes), run:

```sh
node --test --test-concurrency=1 tests/llama.test.ts tests/pilot.test.ts tests/report.test.ts tests/comparison.test.ts
```

This generates a temporary synthetic suite, exercises independent Chromium sessions and checks both local APIs with loopback stubs including redirects, bad replies, usage and size limits. CI needs no model or credentials. To keep mock evidence for a reviewed local suite, use a **new** output directory under an existing private parent:

```sh
parent=$(mktemp -d)
node src/pilot.ts mock ../ux-test-suite "$parent/mock"
node src/pilot.ts mock ../ux-test-suite "$parent/smoke" order-cancellation-smoke
```

The optional final argument selects one reviewed `cancel-order` experiment from ux-test-suite v0.6. The default remains `order-cancellation`. Expand each row in shopper, slot and repetition order:

| Experiment                              | Shoppers (each ID ends in `-shopper`) | Slots                | Repetitions | Steps / seconds per run | Runs |
| --------------------------------------- | ------------------------------------- | -------------------- | ----------- | ----------------------- | ---- |
| `order-cancellation`                    | novice, experienced, exploratory      | baseline, comparison | 1, 2        | 20 / 180                | 12   |
| `order-cancellation-smoke`              | novice                                | baseline             | 1           | 10 / 90                 | 1    |
| `order-cancellation-model-comparison`   | novice                                | baseline, comparison | 1, 2        | 20 / 180                | 4    |
| `order-cancellation-persona-comparison` | novice, experienced                   | baseline             | 1, 2        | 20 / 180                | 4    |

Smoke is mock only. Never pool it with comparison data. The command checks all slots before creating output. It uses the same validated snapshot for the plan and [tester briefs](tester.md). Review the actual prose for synthetic data and withheld information; IDs and schemas cannot enforce this.

Start each signed-in shopper on Your orders with UX-1042 and UX-1043 both Pending. Record the fixture revision separately and hold the shop, browser, harness and evaluation conditions fixed. Match repetition 1 with 1 and 2 with 2, recording seeds if supported. Keep baseline fixed across comparisons. Only the brief varies in the persona plan. Both local slots use one artifact at different temperatures, so report a **configuration comparison** rather than a model effect. Mock slots use the same script. See [ADR 0021](adr/0021-cancellation-plans.md).

## Opt in to local inference

Use a dedicated trusted server with JSON schema support and no authentication. Keep debug, prompt and request body logging off, disable proxies and shared prompt caches, and allow no other clients. Bind only to IPv4 loopback. Never supply real credentials. The operator is responsible for verifying the server and weights.

### llama.cpp

With an existing Qwen2.5-0.5B-Instruct-GGUF file in `$GGUF`, run in a separate terminal:

```sh
llama-server -m "$GGUF" --alias qwen-pilot --host 127.0.0.1 --port 8080 -c 4096 -np 1 -t 4 -tb 4 --threads-http 2 --offline --no-webui --no-slots --no-cache-prompt --cache-ram 0 --log-disable
```

Set `MODEL_REVISION` to the verified model commit or file SHA-256 (40 or 64 lowercase hex digits). Set `SUITE` to the reviewed checkout. Record the model name, quantization, server build, launch settings and suite commit alongside the experiment notes. For the reference suite use `d8d5f2e459c5cc0306e88c9d83e34b24706c234f`. Then run:

```sh
parent=$(mktemp -d)
PILOT_ORIGIN=http://127.0.0.1:8080 PILOT_MODEL=qwen-pilot \
PILOT_REVISION="$MODEL_REVISION" PILOT_BASELINE=0 PILOT_COMPARISON=0.6 \
node src/pilot.ts llama "$SUITE" "$parent/real"
```

All five settings are mandatory. Use an explicit port (1–65535), no path or trailing slash, a nonsecret alias (1–64 ASCII letters, digits, underscores or hyphens) and distinct temperatures from 0 to 2 with up to three decimal places. Both slots use the same server and declared revision. The command does not verify the declaration against the weights. Stop the server after use.

### Ollama

Use the same five settings and suite requirements. Choose a dedicated Ollama instance with outbound network access blocked and no signed-in account. Start the server with cloud features disabled and verify that your build honors this setting:

```sh
OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NUM_PARALLEL=1 ollama serve
```

Verify that `qwen-pilot` already resolves to the intended **local** weights, reviewed short template and tokenizer. Check the digest against `MODEL_REVISION` and keep the mapping fixed throughout the batch. Reject remote-backed aliases even if their names look local. Tags, paths and aliases containing `cloud` (case insensitive) are refused. The client never pulls a model or tries another endpoint. If the local model is absent, stop and check provisioning.

```sh
parent=$(mktemp -d)
PILOT_ORIGIN=http://127.0.0.1:11434 PILOT_MODEL=qwen-pilot \
PILOT_REVISION="$MODEL_REVISION" PILOT_BASELINE=0 PILOT_COMPARISON=0.6 \
node src/pilot.ts ollama "$SUITE" "$parent/ollama"
```

The native `POST /api/chat` request uses the action schema as `format`, `num_ctx: 4096`, `num_predict` up to 32 and `keep_alive: 0` to request unloading after each decision. Reloading weights may increase latency. Require `done: true`, `done_reason: "stop"`, an assistant message with JSON string content and positive integer `prompt_eval_count` and `eval_count` within the request limits. Stop the server after use.

## Limits and evidence

The command schedules serially against the `correct` [shop](reference-shop.md). Each attempt gets a fresh customer, credential, browser, provider and history. The browser deadline starts at fixture setup; the tester reserves two seconds for teardown. Timers cannot guarantee cleanup or disk latency or undo submitted work.

Each decision sends a fresh system instruction and one JSON user message (selected brief, projected state and at most four recent action/state pairs). Both APIs use `stream: false`, no tools, redirects or retries, and a one-action JSON schema. llama.cpp uses `POST /v1/chat/completions` with `cache_prompt: false`. The tester accepts up to 8,000 reported tokens per attempt before acting. It reserves one token per UTF-8 input byte before dispatch; allow a further 768 tokens for instructions and chat framing on the final request (8,768 maximum including that margin). Each request must fit 4,096 tokens including the margin and at most 32 generated tokens. These estimates assume the reviewed byte-based tokenizer and short chat template. Oversize context stops before dispatch. Responses over 64 KiB, malformed replies or inconsistent usage stop the attempt. Aborting fetch cannot guarantee server cancellation.

Set `PILOT_INSTRUCTIONS=v2` on either local command to opt into clearer stop instructions. The shopper decides from the current visible state and objective: choose `finish` when the goal is already met, even if a previous control is gone, and choose `blocked` only when the goal is unmet and progress is impossible. The instruction explains `pending` and `cancelled` and distinguishes the target order from the other order. Unset or set `PILOT_INSTRUCTIONS=v1` to use the original prompt; any other value is rejected for local slots. Both APIs use the same instruction, action set and limits. Mock runs are unaffected.

Exit 1 with a generic diagnostic means setup or batch failure; check arguments, suite, settings and output location. Exit 0 means the schedule was recorded. Inspect **every** `run-*/run.json`, sorted by `position`, including provider and browser failures. Directories are private and files owner-only. Keep them outside version control, review before sharing and delete when no longer needed. A repeat requires a new destination.

Each record links `attempt_id` to `planned.run_id`, the original slot and budget, experiment and suite revision. It includes configuration ID, declared model revision, temperature, elapsed milliseconds from fixture setup through browser cleanup, and `report` with initial state when available, ordered steps, stop and validated token usage. A missing initial state or null post-action state is an evidence gap. Usage may be partial on failure; mock counts are synthetic and local cost is unavailable (`null`). No raw page, prompts, responses, server address or credentials are saved.

`finish` and `blocked` are tester decisions. A stop is never an assertion verdict. [Evaluate traces](evaluation.md) separately against matching withheld checks. The restricted controls remove many possible interactions, the fixed order may introduce timing bias, and two repetitions per configuration cannot establish statistical significance, model superiority or human behavior. See [ADR 0009](adr/0009-local-pilot.md).

The configuration ID is `mock-v1`, `llama-v1-t<temperature>` or `ollama-v1-t<temperature>` by default, and `llama-v2-t<temperature>` or `ollama-v2-t<temperature>` on opt-in. [Replay](reports.md) supports both revisions, requires one provider, instruction revision and model revision per batch, and labels nonempty reports `mock`, `llama`, `ollama`, `llama-v2` or `ollama-v2`. [Comparison](comparison.md) and HTML pairing require matching labels, so an instruction change cannot be mistaken for a matched comparison. The comparison command still accepts two historical unlabeled reports; replay historical batches to recover their labels before comparing them with labeled reports. The [matrix](matrix.md) keeps the revisions in separate groups. Include model revision, template, server build and temperatures in the conditions you verify separately. See [ADR 0027](adr/0027-local-stop-instructions.md).

## Local reference results

We ran the reviewed suite above on the correct synthetic shop using [Qwen2.5-0.5B-Instruct, Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) (GGUF SHA-256 `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db`) and [llama.cpp b13733](https://github.com/ggml-org/llama.cpp/releases/tag/b13733) on Linux x64 with the settings above. The plan revision was `4f8f2c2a18ffb96e5b1bd6ec5bbbf89ebf82ce6737ad0bbc39a8e105e125a5e4`. Each batch had 12 distinct attempts matched to that plan. No sampling seed was fixed. Cost was unavailable.

An initial batch offered cancellation even after the visible button disappeared. Eleven decisions were rejected as invalid, classified as infrastructure failures, and one attempt passed with a `blocked` stop. The provider now offers cancellation only on a pending target. The tester still checks the response independently. We reran the entire schedule after this correction:

| Temperature | Attempts | Tester stop | Checks passed | Reloaded | Input / output tokens | Total duration |
| ----------- | -------- | ----------- | ------------- | -------- | --------------------- | -------------- |
| 0           | 6        | 6 blocked   | 6 of 6 runs   | 0        | 2,602 / 78            | 23,919 ms      |
| 0.6         | 6        | 6 blocked   | 6 of 6 runs   | 4        | 3,557 / 103           | 31,192 ms      |

For each record we checked its planned slot and revision, then passed the attempt ID as the execution ID, the report and the snapshot's assertion digest to `evaluateTester`. The last capture showed UX-1042 Cancelled and UX-1043 Pending in all twelve runs. Only four confirmed that state after a reload. Every tester reported being blocked despite completing the task. This mismatch shows why the tester's stop alone cannot measure task success or explain what a person would find difficult.

### Native Ollama replay

We repeated the schedule with [Ollama v0.40.26](https://github.com/ollama/ollama/releases/tag/v0.40.26) on Linux x64, the same verified Q4_K_M file imported locally, and suite commit `824e9b831ab017e54e3490f5fffd940f805caec1`. The plan revision was unchanged. We used an isolated model directory, cloud disabled, four CPU threads, a single parallel slot, 4,096 tokens of context and the ChatML template below. No seed or cost estimate was supplied.

```text
TEMPLATE """{{- range .Messages }}<|im_start|>{{ .Role }}
{{ .Content }}<|im_end|>
{{ end }}<|im_start|>assistant
"""
PARAMETER stop <|im_end|>
PARAMETER stop <|im_start|>
```

| Temperature | Attempts | Tester stop | Checks passed | Reloaded | Input / output tokens | Total duration |
| ----------- | -------- | ----------- | ------------- | -------- | --------------------- | -------------- |
| 0           | 6        | 6 blocked   | 6 of 6 runs   | 0        | 2,602 / 78            | 37,416 ms      |
| 0.6         | 6        | 6 blocked   | 6 of 6 runs   | 1        | 2,840 / 95            | 40,398 ms      |

All twelve distinct attempts passed the independent checks on the last observed order states. Just one included a reload. Treat this as a local integration check: the two services use different model-loading policies and the batches do not establish a latency ranking.

### Stop instructions: fresh control and opt-in runs

We repeated `order-cancellation` with [suite v0.7.0](https://github.com/KroderDev/ux-test-suite/tree/a8325ef727e021dec0c6bfab7f65934e1e95f688), the same plan revision, verified Q4_K_M artifact, server builds and CPU settings above. We ran v1 then v2 on llama.cpp, then v2 then v1 on Ollama. Each row used fresh sessions, six at temperature 0 and six at 0.6. There was no fixed seed. The table uses [offline diagnosis](diagnose.md) to count raw stops and outcomes separately.

| Service   | Instructions | Observed passes | Stopped `blocked` after pass | Stopped `finish` | Pass confirmed by final reload |
| --------- | ------------ | --------------- | ---------------------------- | ---------------- | ------------------------------ |
| llama.cpp | v1           | 12/12           | 11                           | 1                | 1                              |
| llama.cpp | v2           | 12/12           | 0                            | 12               | 0                              |
| Ollama    | v1           | 12/12           | 12                           | 0                | 2                              |
| Ollama    | v2           | 12/12           | 0                            | 12               | 0                              |

On this working shop, the revised stop decisions aligned with the last visible state more often. They provided **less persistence evidence**: none of the 24 v2 attempts confirmed the cancellation by reloading. There were no missing observations or infrastructure failures. An earlier control had 24 blocked declarations in 24 successful attempts, versus 23 in these fresh controls. Retain v1 as the default; this small run with one model and no negative variants cannot establish how v2 handles an unmet objective. Two blank reviewer ballots per batch exercised the handoff only. Human agreement remains unknown.
