# Offline evidence reports

From a Node 24 checkout with dependencies installed, select the reviewed local suite used by the [pilot](pilot.md) and one saved batch directory containing `run-*/run.json`. Choose a new destination outside both inputs under an existing private parent:

```sh
node src/report.ts "$SUITE" "$BATCH" "$PARENT/report"
node src/report.ts "$SUITE" "$SMOKE_BATCH" "$PARENT/smoke-report" order-cancellation-smoke
```

The command needs no browser, model or network. Exit 0 creates `report.json` and `report.md` (0600) in a new directory (0700). Identical inputs produce identical bytes, independent of directory order. Exit 1 prints `Report failed` without input details. Check the paths, permissions and batch; discard any partial output after a write failure and retry with a new destination. Existing destinations are refused.

Use stable private directories without symlinks or concurrent writers. The command checks regular files up to 64 KiB, at most 128 entries per suite input directory and at most twelve run directories. Only `run.json` is read inside each run. Keep reports private, outside version control, and review before sharing. They contain identifiers and timings, but omit prompts, free text, paths and provider settings.

## Reading the report

Use the same optional final experiment ID as the [pilot](pilot.md), defaulting to `order-cancellation`. Version 1 lists every slot in plan order, grouped by scenario, persona and model slot. Every metric uses **planned slots**: twelve overall in the original plan, four in each comparison (two per group), one in mock smoke. Even an empty batch retains every missing slot. Extra directories beyond the selected count are rejected. Match pairs by repetition and include gaps and faults. Different temperatures compare configurations. Never combine experiments, even with the same claimed suite revision.

| Metric                    | Count a slot when                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `success`                 | The independent [evaluator](evaluation.md) returns `pass`.                                                                                   |
| `friction`                | The tester stopped with `blocked`, even after observable success.                                                                            |
| `blockers`                | The evaluator found a visible sign-in requirement (`blocked`).                                                                               |
| `infrastructure_failures` | The evaluator returned `infrastructure_failure`.                                                                                             |
| `missing_observations`    | The slot is absent or validated observations do not cover the initial state and every recorded action, including interrupted final captures. |

Counts overlap. A `finish` stop can accompany `failure`; a `time-limit` can leave evidence `unverified`. Unreviewed assertion bytes also yield `unverified`, even with complete observations. A missing directory gives `absent` with null attempt fields and no references. An existing directory with a missing or unreadable record fails the batch. Each saved slot links its attempt UUID to the plan run ID, duration in milliseconds, step count, stop and evaluated outcome. Evidence references append `-initial` or `-step-N` to the run ID; resolve them in that attempt's private trace, never as paths.

The reporter checks position, entire planned run, experiment and suite revision against one loaded snapshot. It rejects duplicate slots or attempt IDs, invalid stops, inconsistent declared model revisions or settings, and unsupported matrices. It ignores claimed verdicts. Records have no authenticated batch ID: compatible attempts from different batches cannot reliably be distinguished. Protect the original association and do not pool batches. These small synthetic comparisons do not measure human usability.

## Verify

`validateReport` in `src/report.ts` returns normalized v1 data after checking standalone JSON shape, expected identities, caps, references, groups, totals and stop/outcome consistency. For example, `provider-error` cannot yield success, but a tester may declare `blocked` after successful cancellation. A provider fault requires observations through the last completed step. An interrupted browser read may lack its final observation. A completed step at the cap ends the session before another decision. Legacy twelve-slot reports may omit the provider; new nonempty plans require a label. Smoke reports are for setup checks only and cannot be compared. Validation cannot authenticate evidence; rerun the command against the original inputs to verify outcomes. See [ADR 0021](adr/0021-cancellation-plans.md).

```sh
node --input-type=module -e 'import { readFileSync } from "node:fs"; import { validateReport } from "./src/report.ts"; validateReport(JSON.parse(readFileSync(process.argv[1], "utf8")))' "$PARENT/report/report.json"
node --test tests/report.test.ts
```

The self-contained mixed replay supplies the documented reviewed digest at the snapshot boundary. Its five saved attempts and seven absent slots give 1/12 success, 2/12 friction, 1/12 observed blockers, 1/12 infrastructure failures and 9/12 missing observations. The separate command test loads synthetic assertion bytes and expects `unverified`. See [ADR 0012](adr/0012-offline-reports.md).
