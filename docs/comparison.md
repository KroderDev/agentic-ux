# Offline regression comparison

From a Node.js 24 checkout with `pnpm install --frozen-lockfile`, compare two private JSON bundles in baseline, candidate order:

```sh
node src/compare.ts baseline.json candidate.json
```

No network, browser, model, credentials or live target is needed. Stdout is one version 1 JSON object under 4 KiB. Only fixed labels, counts and check IDs leave the comparator. Keep the association with the two revisions in the trusted job record.

## Bind the evidence

The coordinator assembles each bundle at collection time. Use a stable private directory, no concurrent writers or symlinks, and a regular UTF-8 JSON file of at most 128 KiB per side. Supply exactly these fields:

- `targetRevision`: lowercase SHA-256 of the immutable target build bytes. May differ between sides. For a self-check, compare the same bundle twice.
- `conditions`: lowercase SHA-256 of the exact same-format, nonsecret conditions manifest for that collection. Use a reviewed fixed-order JSON array, UTF-8 without a trailing newline, with pinned values for target family, fixture seed, runner and evaluator versions, both model slot revisions and generation settings, budgets, pilot viewport, browser build, OS image, fonts, locale, device scale and probe modes. Include any other behavior-affecting settings. Exclude the changing target revision. Hash the actual settings separately on each side. Never include credentials, even in the hash input. If provenance or settings are unknown, stop rather than substituting defaults or reusing a label.
- `report`: the parsed [pilot report.json](reports.md). `validateReport` checks the v1 plan, including slot order, run IDs, repetitions, scenario, persona and model, evidence references, groups and totals. Both reports must have the same suite digest. Attempt UUIDs need not match.
- `captures`: exactly two objects, each with `layout` and `keyboard` containing the parsed stdout of independent [layout](layout.md) and [keyboard](keyboard.md) runs respectively. Collect twice per side; don't duplicate a capture. Keep v1 probe and fixture revisions, 390×720 and 1280×720 matrices, variants, rules and controls fixed. The probes exercise their own synthetic fixtures, not the pilot application.

For example, given those parsed objects, serialize `JSON.stringify({targetRevision, conditions, report, captures: [{layout: layout1, keyboard: keyboard1}, {layout: layout2, keyboard: keyboard2}]})`. Preserve the original inputs privately. Digests check format and equality, not authenticity. The v1 producers cannot prove build association, settings or independent repetition. Use trusted collection records, never metadata suggested by a tester or page. Select a reviewed known-good baseline before inspecting candidate outcomes; refresh it explicitly when changing conditions.

## Interpret results

| Exit | `status` | Meaning |
| --- | --- | --- |
| 0 | `clean` | All 20 deterministic checks comparable, no new failures. Existing defects may persist. |
| 1 | `regressed` | At least one baseline pass twice became a violation twice for the same check. Takes precedence over unavailable checks. |
| 2 | `invalid` | Wrong invocation, missing, unsafe, malformed or incompatible evidence. No deltas. Fix inputs. |
| 3 | `unavailable` | No confirmed regression but at least one unstable, unsupported, unavailable or inconclusive check. Recollect before drawing conclusions. |

`regressions` and `unavailable` list width/condition/rule IDs with a control for name checks. Review the matching private observations. Only categorical lab findings (final overflow >1 CSS px, non-input shift score >0.01), empty names and observed focus barriers count. Durations, raw timing differences and one-off changes never establish a regression.

Read `advisory.status` separately. `available` shows baseline and candidate success counts and `successDelta` (candidate minus baseline) over 12 planned slots and each two-slot cohort. Any evaluator blocker or tester block makes that side `blocked`; otherwise absent slots, incomplete observations, infrastructure failure or unverified outcomes make it `unavailable`. Either suppresses all success deltas, with blocks taking precedence. Neither affects the gate. Consult the private reports for individual reasons. These small samples do not establish significance or human usability.

## Bounded synthetic CI example

`pnpm check` already exercises the CLI via `node --test tests/comparison.test.ts`. To retain a sanitized artifact, use the following steps after checkout and dependency installation on a fresh Linux runner with read-only repository permissions. The shell commands also work locally in a fresh checkout. The synthetic candidate loses 12 successes but exits 0. Only exit 1 denotes a regression; other nonzero exits stop the example as an evidence error. Upload only the named summary, never inputs, traces or logs. Keep paid runs outside this job and require explicit operator opt-in and a separate budget for any such collection.

```yaml
- name: Compare synthetic evidence
  id: compare
  timeout-minutes: 1
  shell: bash
  run: |
    set -eu
    umask 077
    inputs=$(mktemp -d)
    trap 'rm -rf "$inputs"' EXIT
    node tests/comparison-example.ts "$inputs"
    cd "${GITHUB_WORKSPACE:-$PWD}"
    set -C
    node src/compare.ts "$inputs/baseline.json" "$inputs/candidate.json" > comparison.json
- uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9
  if: steps.compare.outcome == 'success'
  timeout-minutes: 1
  with:
    name: synthetic-comparison
    path: comparison.json
    retention-days: 1
    if-no-files-found: error
```

See [ADR 0015](adr/0015-offline-comparison.md).
