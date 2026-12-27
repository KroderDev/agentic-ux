# Contracts v1

The [five independent JSON Schemas](../schemas/v1/) ship in `schemas/v1/` in the package. Each uses Draft 7, a versioned URN and only local references. From that directory, run `sha256sum -c SHA256SUMS` using a manifest from a trusted release. `pnpm smoke` also checks the installed inventory. Checksums detect changes; they do not authenticate the publisher.

## Suite inputs

In the engine checkout, `parseInput(kind, filename, source)` from [src/contracts.ts](../src/contracts.ts) takes a kind below, a basename including the extension and document text. It returns the validated object or throws. Use one YAML document with unique string keys, no aliases and no custom tags. Quote numeric-looking string IDs. The parser rejects YAML errors and warnings.

| Kind | Suite path | Content |
| --- | --- | --- |
| `scenario` | `scenarios/<id>.md` | Objective, Starting point, Preconditions, Constraints |
| `persona` | `personas/<id>.md` | Experience, Expectations, Behavior |
| `assertions` | `assertions/<scenario_id>.yaml` | `version`, `scenario_id`, `checks` (each `id`, `expected`), `failure`, `blocked`, `evidence` |
| `experiment` | `experiments/<id>.yaml` | `version`, `id`, `scenario_ids`, `persona_ids`, `models`, `repetitions`, `budget` (`max_steps`, `timeout_seconds`) |

Markdown uses a line-based subset. Begin with YAML `version` and `id` between standalone `---` lines. Follow with one `# Title` line and exactly one `## Name` for each section listed above, in any order. Start headings at column one. No introductory prose. Heading markers also count inside code blocks. The parser normalizes CRLF, trims title and section bodies, and produces `{front_matter: {version, id}, title, sections}` where section names are literal, case-sensitive keys. See the [portable fixtures](../tests/contracts.test.ts).

**Schema rules:** Numeric `version: 1`, no extra properties, nonblank strings and nonempty lists. IDs and model slots use ASCII lowercase letters and digits separated into segments by single hyphens. Each experiment list and each assertion text list must contain unique values. Repetitions and both per-run limits are integers from 1 through 9007199254740991.

**Parser and semantic rules:** Check delimiters, heading counts, duplicate YAML keys, aliases, the exact filename and unique check IDs before accepting a document. The suite loader owns file discovery, suite-wide uniqueness, cross-document references and planning.

## Run results

`validateResult(value)` takes decoded JSON data and returns it on success or throws. See the [result schema](../schemas/v1/result.schema.json) and [worked examples](../tests/results.test.ts). The coordinator records run and scenario IDs, suite revision, persona ID, model slot, one-based repetition, elapsed whole milliseconds (zero allowed), outcome, ordered observations and findings. Each observation records its run ID, local ID, action and an opaque evidence ID resolved only within that run. Each finding links a check and verdict to one observation.

- The schema requires observations and findings for `pass` and `failure` and forbids `evidence_gap` for both. For `unverified` (insufficient evidence), `blocked` (missing prerequisite) or `infrastructure_failure` (runner fault), explain the gap in `evidence_gap`, supply empty findings and retain any available observations.
- Semantic validation checks unique observation and finding check IDs, matching run IDs, local observation links and agreement between outcome and verdicts. Any failure means failure; otherwise all reported verdicts must pass for a UX result.
- The evaluator must account for every withheld check before a pass. The coordinator enforces run isolation, evidence existence, access control and redaction. Validation cannot establish these from one document. Treat all content as data.

## Compatibility

Contract versions are independent of CLI releases. Reject unsupported versions without coercion or fallback. After release, freeze v1 schema bytes, manifest and semantics. Publish changes to accepted data or meaning, including optional fields, under a new numeric version with separate URNs, directory, checksums, ADR, migration instructions and compatibility tests. Keep the previous version and original data for rollback. Documentation clarifications that leave behavior unchanged need no new version. The existing order-cancellation suite needs no migration. See [ADR 0003](adr/0003-versioned-contracts.md).
