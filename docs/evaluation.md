# Evaluate cancel-order evidence

The evaluator runs after the tester or scripted run. It uses the ordered, scrubbed browser observations to independently grade the two held-out checks: UX-1042 is canceled after the final action and UX-1043 is still Pending. It does not read tester decisions, fixture names, prior verdicts, or free-text claims as evidence.

## Reproduce from a checkout

Use Node 24 with the project's dependencies and Playwright Chromium installed. From the repository root:

```sh
run=$(node src/scripted.ts correct)
run_id=$(node -p 'JSON.parse(process.argv[1]).run_id' "$run")
run_json=$(node -p 'JSON.parse(process.argv[1]).artifactDir + "/run.json"' "$run")
node src/evaluation.ts "$run_id" "$run_json"
```

The command prints JSON with `stop`, the validated v1 `result`, and the sanitized `evidence` indexed by `evidence_ref`. The correct variant yields `pass`; `non-persistent` and `wrong-order` yield `failure`, `blocked` yields `blocked`, and `ambiguous` yields `unverified`. The evaluator does not overwrite the input artifact. Use the ID returned by the runner, not an ID read from the artifact under review. Exit status 0 means a result was emitted, not that the scenario passed; unreadable or malformed JSON and invalid command arguments exit 1 with a generic diagnostic.

The checkout command defaults to the reviewed assertion interpretation. To evaluate against a local suite copy explicitly, pass its assertion file as the third argument:

```sh
node src/evaluation.ts "$run_id" "$run_json" /path/to/ux-test-suite/assertions/cancel-order.yaml
```

The matching external reference is `assertions/cancel-order.yaml` at `d8d5f2e459c5cc0306e88c9d83e34b24706c234f`, SHA-256 `f26b390c410da5733470290d1a3f7d5360599b31cda0d1df47a355fde9ebc05f`. If an explicitly selected file differs, the result is `unverified` and requires review, even if the change appears formatting-only. No external checkout is needed for the local command or tests.

## Coordinator integration

- `evaluateScripted(expectedRunId, parsedRunJson, assertionDigest)` checks the runner UUID, synthetic run metadata, action prefix, ordered IDs and timestamps, and one-to-one run-scoped evidence references. Use the reviewed digest above for the standalone fixture or the digest from a trusted suite snapshot for suite evaluation.
- `evaluateTester(run, { run_id: executionId, report }, assertionDigest)` accepts the `runTester` report directly inside an envelope created by the coordinator when the report returns from that execution. `run` contains `run_id`, `scenario_id`, `suite_revision`, `persona_id`, `model`, `repetition`, and `duration_ms`; all are trusted coordinator metadata, and `run_id` must identify the actual execution, not a reused plan slot. The evaluator rejects a missing or mismatched envelope, validates actions and capture order, and gives each capture a run-scoped evidence reference. Tester ordering comes from the report array, which contains no independent timestamps.
- For suite evaluation, pass `suite.assertionDigest(run.scenario_id)` from the same `loadSuite` snapshot that supplied the plan and brief. Absent or unrecognized digests require review. Keep assertions, digests, and evaluator output out of the tester context.

## How to read results

| Evaluation meaning   | v1 `result.outcome`      |
| -------------------- | ------------------------ |
| Passed               | `pass`                   |
| Failed               | `failure`                |
| Blocked              | `blocked`                |
| Inconclusive         | `unverified`             |
| Infrastructure error | `infrastructure_failure` |

A verdict needs a readable order history and a final capture of both identities and statuses. Both findings reference that final capture. If the tester ends without a browser action and both orders are still pending, the initial capture shows the cancellation failed. An already-canceled target without a recorded cancellation from Pending cannot pass. The final capture must not be substituted with an earlier successful capture when the final read is missing. Step and token limits can still leave complete final evidence; the stop remains visible. A time limit is inconclusive because an action may have started after the last capture. Browser and provider faults and malformed provider replies are infrastructure failures when the run evidence is structurally consistent.

Both orders must start pending. A pending target permits a retry even if the other order has been canceled. Keep the observations: a final canceled UX-1043 is a failure even if UX-1042 is now canceled too. To pass, both orders must have been pending before each cancellation attempt.

The current observer can positively identify the sign-in blocker. It cannot distinguish a missing required order or a generic access-denied page from other unrecognized UI, so these cases remain unverified without a producer that records that distinction. Ambiguous identities and missing order status evidence are also unverified. The evaluator does not require a new reload: it grades the state after the last observed action because the assertion does not require persistence across reloads. The normal script does reload, which exposes the non-persistent variant; a run that ends earlier cannot establish persistence.

Run association is a consistency check, not authentication of artifact contents. A bare tester report has no execution ID; the coordinator must bind it at capture time, protect retained artifacts, and avoid re-labeling stale evidence. The evaluator does not replay actions or verify backend state.
