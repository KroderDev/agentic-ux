# Offline evidence reports

From a Node 24 checkout with dependencies installed, select the reviewed local suite used by the [pilot](pilot.md) and one saved batch directory containing `run-*/run.json`. Choose a new destination outside both inputs under an existing private parent:

```sh
node src/report.ts "$SUITE" "$BATCH" "$PARENT/report"
```

The command needs no browser, model or network. Exit 0 creates `report.json` and `report.md` (0600) in a new directory (0700). Identical inputs produce identical bytes, independent of directory order. Exit 1 prints `Report failed` without input details. Check the paths, permissions and batch; discard any partial output after a write failure and retry with a new destination. Existing destinations are refused.

Use stable private directories without symlinks or concurrent writers. The command checks regular files up to 64 KiB, at most 128 entries per suite input directory and at most twelve run directories. Only `run.json` is read inside each run. Keep reports private, outside version control, and review before sharing. They contain identifiers and timings, but omit prompts, free text, paths and provider settings.

## Reading the report

Version 1 lists all twelve slots in plan order, with six groups by scenario, persona and model slot. Every metric gives a numerator over **planned slots** (two per group, twelve overall). There is no division by observed attempts. Even an empty batch has twelve missing slots; zero-size plans are rejected, so no denominator is zero.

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

`validateReport` in `src/report.ts` checks the standalone JSON shape, expected identities, references, groups and totals. It cannot authenticate evidence; rerun the command against the original inputs to verify outcomes.

```sh
node --input-type=module -e 'import { readFileSync } from "node:fs"; import { validateReport } from "./src/report.ts"; validateReport(JSON.parse(readFileSync(process.argv[1], "utf8")))' "$PARENT/report/report.json"
node --test tests/report.test.ts
```

The self-contained mixed replay supplies the documented reviewed digest at the snapshot boundary. Its five saved attempts and seven absent slots give 1/12 success, 2/12 friction, 1/12 observed blockers, 1/12 infrastructure failures and 9/12 missing observations. The separate command test loads synthetic assertion bytes and expects `unverified`. See [ADR 0012](adr/0012-offline-reports.md).
