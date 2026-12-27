# ADR 0004: Plan experiments from selected local inputs

Status: Proposed

## Context

The coordinator in [ADR 0001](0001-run-boundaries-and-evidence.md) needs reproducible schedules before any session starts. A suite may be an uncommitted directory with no Git metadata. Withheld checks affect the revision but must stay out of the schedule.

## Options considered

A Git revision misses local edits and includes unrelated changes. Hashing all documents works without Git but changes every run ID when another experiment changes. Hashing just the selected files adds a selection step but ties identity to the exact inputs used.

## Decision

The packaged CLI validates all inputs using [ADR 0003](0003-versioned-contracts.md), so Ajv and yaml now ship as runtime dependencies. The loader rejects links at the suite root, input directories and files, requires exact filenames, pairs scenarios with assertions and resolves references only in the current suite's maps. Use a stable checkout; file checks do not protect against concurrent replacement.

The coordinator's offline plan v1 contains identifiers and budgets only. Select the experiment, its scenarios, matching assertions and personas. Sort their slash-separated suite-relative paths in ASCII order. Hash the UTF-8 bytes of each file, including whitespace, using SHA-256 with lowercase hexadecimal output. Hash the compact UTF-8 JSON array of `[path, hash]` pairs the same way to obtain `suite_revision`.

Reject products over 10,000 before materializing runs. Traverse scenario, persona and model arrays in declaration order, then repetitions starting at one. Append a hyphen and the one-based run position to the revision for `run_id`. These IDs identify planned slots; separate executions still require isolated sessions and artifact storage.

## Consequences

The [commands](../../README.md#plan-an-experiment) are additive. Existing options and v1 documents need no migration. Retain original inputs and the CLI version for replay; rollback to the earlier CLI removes the commands. Version incompatible plan changes separately. Verify with `pnpm check` across independent suites and `pnpm smoke` against the packaged binary as in [ADR 0002](0002-cli-and-release-boundaries.md).
