# Offline stop diagnosis

From the repository root with Node.js 24, run:

```sh
node src/diagnose.ts <suite> <experiment> <batch>
```

Supply the matching local suite checkout, an experiment ID and the directory of one saved tester batch. The command doesn't run a browser or a model. It writes one JSON object to stdout. Invalid arguments or a batch that cannot be validated produce no JSON, `Diagnosis failed` on stderr and exit status 1. The synchronous `diagnose(args: string[])` API takes the same three arguments, returns the object and throws `Error("Diagnosis failed")` on invalid input.

| Supported experiment                    | Planned slots | Maximum steps per slot |
| --------------------------------------- | ------------: | ---------------------: |
| `order-cancellation`                    |            12 |                     20 |
| `order-cancellation-smoke`              |             1 |                     10 |
| `order-cancellation-model-comparison`   |             4 |                     20 |
| `order-cancellation-persona-comparison` |             4 |                     20 |

The command uses the report reader's existing limits on suite input directories (128 entries each), input file size (65,536 bytes), batch entries (at most the number of planned slots) and steps (the matching plan's budget). Each of its three arguments must be nonempty and at most 4,096 JavaScript string units. A batch with no recorded attempts is valid.

## Version 1 output

The only top-level fields are `version` (integer `1`), `experiment_id`, `suite_revision`, `summary` and `slots`. Slots are in plan order, including absent slots. Each slot has exactly `stop`, `outcome`, `initial` and `steps`. An absent slot is `{"stop":null,"outcome":"absent","initial":null,"steps":[]}`.

- `stop` is the replay-validated tester stop code: `finish`, `blocked`, `step-limit`, `token-limit`, `time-limit`, `browser-error`, `provider-error`, `invalid-response` or `invalid-usage`. It is separate from `outcome`, which is computed by replay rather than copied from a stored verdict.
- `initial` and step `state` use the same vocabulary. `neither`, `target-only`, `other-only` and `both` say which orders were observed as cancelled. The remaining labels are `sign-in-required`, `ambiguous-orders` and `unrecognized-ui`. `null` means no valid observation was available.
- Each step has only `action` (`cancel-target` or `reload`) and `state`. An unrecognized action is omitted; recognized actions with missing or invalid states retain `null`. Exact state shapes are checked independently of the verdict, so valid captures remain visible even if later evidence is malformed or replay cannot reach a verdict. A label on an `unverified` slot describes a recorded view, not a verified result.

Every summary value is a nonnegative integer no greater than `planned`. The six outcome counts partition the plan; the other counts may overlap them and each other.

| Count                    | Meaning                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `planned`                | All planned slots, including absent ones.                                                                                                               |
| `pass`                   | Replay confirmed that only the target order was cancelled.                                                                                              |
| `failure`                | Replay found decisive order evidence that did not meet the checks.                                                                                      |
| `blocked`                | Replay found a decisive sign-in requirement.                                                                                                            |
| `infrastructure_failure` | Replay classified the attempt as an execution failure.                                                                                                  |
| `unverified`             | An attempt exists, but replay did not confirm a verdict, for example with an unreviewed assertion set or interrupted evidence.                          |
| `absent`                 | No attempt exists for the planned slot.                                                                                                                 |
| `observed_sign_in`       | Any projected state was `sign-in-required`, whether or not replay reached a blocked verdict.                                                            |
| `blocked_after_pass`     | The stop was `blocked` and replay returned `pass`.                                                                                                      |
| `finish_without_success` | The stop was `finish` and replay returned `failure` or `blocked`.                                                                                       |
| `pass_after_reload`      | Replay returned `pass`, and the last step was an observed `reload` with `target-only`, matching the observed state after the last `cancel-target` step. |
| `missing_observations`   | The slot was absent, lacked a valid initial or step state, or contained a step whose action could not be projected.                                     |

A stop code records what the tester declared, not why it did so. The output is **custodian-only**: do not give labels, slot sequences or summary counts to reviewers. Plan order and aggregate counts can disclose outcome information even though the output omits run and model identities, paths, credentials, free text and raw traces. See [ADR 0026](adr/0026-offline-stop-diagnosis.md).

## Historical replay

Replaying the [local reference batches](pilot.md#local-reference-results) against `order-cancellation` in ux-test-suite v0.7.0 gave these counts. Each batch had twelve planned and recorded slots.

| Batch                         | Pass | Infrastructure failure | Blocked after pass | Pass after reload |
| ----------------------------- | ---: | ---------------------: | -----------------: | ----------------: |
| llama.cpp, initial action set |    1 |                     11 |                  1 |                 0 |
| llama.cpp, applicable actions |   12 |                      0 |                 12 |                 4 |
| Ollama, applicable actions    |   12 |                      0 |                 12 |                 1 |

Neither applicable-action batch showed a sign-in screen or a missing observation. The recorded stops conflict with the visible goal state in all 24 cases. Only five of those successes also have a matching final reload; the other nineteen leave persistence untested. These counts cannot establish user frustration.
