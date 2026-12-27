# Offline calibration against browser controls v1

This checkout-only Node 24 tool aggregates **scripted** control scores. It does not launch a browser or contact a model. Model-based findings remain **advisory**: require independent evidence and human review before acting. This benchmark supplies no model accuracy estimate or release gate. See [ADR 0016](adr/0016-offline-calibration.md).

## Reproduce a score

Use clean, reviewed checkouts of [ux-test-suite v0.4.0](https://github.com/KroderDev/ux-test-suite/tree/7b0e7ab2dfc1ec5dacc6cc5e2f8202706d793fee) and [agentic-ux v0.4.0](https://github.com/KroderDev/agentic-ux/tree/06d0e0fa2825a7c104b0540aa0ad215d00b34d90) for capture. The latter is separate from this calibration checkout. Verify revisions and worktrees before capture. Follow the suite's [isolation and capture protocol](https://github.com/KroderDev/ux-test-suite/blob/7b0e7ab2dfc1ec5dacc6cc5e2f8202706d793fee/docs/benchmark.md#capture-and-isolation), including its brief isolation check. Keep all plans, assertions, recordings, mappings and scores private and inaccessible to testers. Use fresh contexts and synthetic sessions, locked Chromium headless shell, both default viewport sizes and the same matrix defaults. Record provenance privately; scores omit the engine commit.

For offline replay start in this checkout. Set `suite` to the reviewed suite root and `private` to one existing private capture directory. Supply layout, keyboard and matrix stdout in that order (regular UTF-8 JSON files, at most 1 MiB each). Score only with the reviewed suite script:

```sh
set -eu
umask 077
test "$(git -C "$suite" rev-parse HEAD)" = 7b0e7ab2dfc1ec5dacc6cc5e2f8202706d793fee
test -z "$(git -C "$suite" status --porcelain)"
node "$suite/scripts/benchmark.mjs" "$private/layout.json" "$private/keyboard.json" "$private/matrix.json" > "$private/score.json"
node --input-type=module -e 'import {readFileSync} from "node:fs"; const score = JSON.parse(readFileSync(0, "utf8")); console.log(JSON.stringify({batch:1,score}))' < "$private/score.json" > "$private/batch.json"
node src/calibration.ts "$private/batch.json"
```

The [v1 plan](https://github.com/KroderDev/ux-test-suite/blob/7b0e7ab2dfc1ec5dacc6cc5e2f8202706d793fee/benchmark/v1.json) fixes the fixture revisions and clean baselines. The scorer compares measured states with those baselines, not verdicts. Layout uses final overflow over 1 CSS px and supported shift score over 0.01 excluding recent input. Keyboard uses two names and the bounded focus and activation route. The matrix checks linked visible evidence for both orders after reload and quantity rejection, correction and persistence, including the other line. Three other matrix scenarios are outside the denominator. A successful score can contain misses or gaps; never substitute a pass for a failed replay.

## Input and repeat protocol

Choose the batch count before collecting evidence. Capture each full batch independently and serially under identical conditions in a separate private directory. Repeat the scoring commands with a distinct positive safe integer `batch` for each. Pass **1–32** files together, e.g. `node src/calibration.ts "$first/batch.json" "$second/batch.json"`. Never count rescoring, copying or renumbering a capture as a repeat. Identical scores can arise independently; the operator must establish provenance and comparability.

Each input is a regular file up to 16 KiB, compact UTF-8 JSON as produced by `JSON.stringify` (outer whitespace allowed). Required fields are `batch` and `score` (the entire unmodified scorer object). Only these optional fields are accepted:

- `reviews`: up to 30 triples `[slot, left, right]`, one per reviewed plan slot in this batch. Follow the suite's blinded protocol: a custodian shuffles and masks all 30 windows, including gaps; two independent reviewers lock `problem`, `clean` or `insufficient` before seeing the key or each other's choices. Privately map paired initial decisions back to exact `subject/condition/rule` keys. Omit unpaired slots. Reconcile separately; do not change the original pairs or automated results.
- `usdCents`: known whole US cents for the batch, 0–1,000,000,000. Predeclare one accounting basis across batches (direct capture, scoring and review charges, excluding shared setup). Use zero only for a known zero total; omit if incomplete. Do not supply invoice details or reviewer identifiers.

Invalid files, duplicate keys or batches, unknown or overlapping claims, missing positive slots and inconsistent counts fail the whole invocation with exit 1 and a fixed diagnostic. Exit 0 emits only versioned aggregates. Delete private evidence after review.

## Reading the report

Every pair is `[numerator, denominator]`; **zero denominator means undefined**, including precision with no detections. Pool counts before division. Each batch has 30 rule slots (8 layout, 12 keyboard, 4 order, 6 quantity), including 10 seeded positives and 20 expected negatives. A gap is unobserved, neither a measured miss nor a true negative.

| Field | Numerator / denominator |
| --- | --- |
| `precision` | Hits / detections (hits plus unexpected alarms) |
| `recall` | Hits / all seeded positives, including misses and positive gaps |
| `falsePositiveRate` | Unexpected alarms / observed negatives |
| `coverage` | Observed slots / planned slots; `positiveGaps` and `negativeGaps` count the remainder |
| `repeatability` | Slots with the same detection decision in every batch / slots observed in every batch; `[0,0]` for one batch. Stable errors count as repeatable. |
| `reviewerAgreement` | Exactly equal choices, including two insufficient choices / paired slots. Disagreement is the complementary count over the same denominator. |
| `humanAgreement` | Automated decisions matching both reviewers / observed slots where the reviewers independently agreed on `problem` or `clean`. Excludes gaps, disagreements and insufficient choices. |
| `reviewCoverage` | Paired slots / planned slots |
| `costCoverage` | Batches with known costs / batches |
| `usdCentsPerVerifiedFinding` | Total cents / hits, or `null` if any cost is unknown. Each benchmark-confirmed positive detection counts once per batch, not once per unique defect. |

## Reference replay: three independent captures

With both checkouts pinned as above, three fresh serial Chromium captures each yielded 10/10 seeded detections and 0/20 false alarms. The matrix used ten distinct run IDs per capture, with no reuse across captures. The isolation check preserved all 25 tester briefs. Replaying the three batch files in reverse order gave identical aggregates.

| Metric | Pooled result |
| --- | ---: |
| Precision | 30/30 |
| Recall | 30/30 |
| False positive rate | 0/60 |
| Evidence coverage | 90/90 |
| Repeatability across the three captures | 30/30 |

No paired human labels were collected (review coverage 0/90), so both agreement measures are undefined. No batch had a verified cost (cost coverage 0/3); cost per verified finding is unknown.

These are correlated votes on a small fixed synthetic sample. Repeats test consistency on the same controls; they do not add new defects, participants or sites. Perfect observed counts cannot establish production error rates, field performance, accessibility conformance or human usability. Run `node --test tests/calibration.test.ts` for offline checks with synthetic edge cases.
