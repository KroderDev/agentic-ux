# Review a report offline

Convert the `report.json` from [offline replay](reports.md) into a single private HTML file. From the checkout, using Node 24:

```sh
node src/html.ts /private/run-a/report.json /private/evidence.html
node src/html.ts /private/run-a/report.json /private/comparison.html /private/run-b/report.json
```

Open the resulting `.html` directly in a browser. It needs no server or network. Report A is the first input; Report B is the optional third argument. An existing destination is never overwritten. A failed checkout command exits nonzero with `HTML report failed`. The synchronous module API is `writeHtml(reportPath: string, outputPath: string, comparisonPath?: string): void`; invalid input or an unavailable destination throws.

## Read the findings

- Overall and group figures show counts as **observed count / planned slots**. Missing attempts stay in the denominator. Filters only change the drill-down list.
- Evaluator success and tester friction can occur in the same slot. A tester stop of `blocked` is distinct from a verified blocker, and infrastructure failures are separate from both. Missing observations mean one or more expected captures are absent, including slots with no attempt.
- Group labels show scenario, persona and configuration. The replay's model slots represent settings for the same model artifact, not independent models. Mock runs check execution plumbing.
- Two reports must use the same plan, ordered slot identities, suite revision and known provider. Smoke runs can be viewed individually only. Inspect corresponding groups and slots descriptively; the report does not rank results or establish causality. Matching metadata does not verify deployment, artifact, recording conditions or independent sampling across reports.
- Use **Review planned slots** to jump to the list. Tab to the group and finding selectors and use the arrow keys to change their selections. Either side of a pair can match a finding filter. Tab to a slot and press Enter or Space to open its stop, duration, steps and evidence references. Without JavaScript the filters are hidden, but all summaries and slot disclosures still work. Paired findings stack on narrow screens.

## Input and privacy boundary

The renderer accepts only the normalized v1 replay report accepted by `validateReport()`. It does not accept raw runs, traces, other report kinds, or unsupported versions. Each input must be a regular UTF-8 JSON file, without a byte-order mark and at most 1 MiB. Input paths and the destination must not use symlinks or `..`. Use an existing private directory and stable files under your control. Path checks are not a sandbox against another process that can replace ancestors concurrently.

The output is created exclusively with owner-only permissions (`0600` on POSIX). It contains no attempt identifiers, prompts, trace text or linked evidence. Evidence references are inert labels. A restrictive content security policy allows only the exact embedded styles and filter script; the script only updates visibility and status text. The same normalized input, in the same comparison order, produces identical bytes. Store and share the generated file as private evidence; it still contains suite and finding metadata.

## Verify

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
pnpm exec tsc --noEmit
pnpm exec prettier --check src tests
node --test --test-concurrency=1 tests/html.test.ts
git diff --check
```

The tests open local files in offline Chromium, exercise keyboard filtering and disclosures at 320 pixels, check comparison with JavaScript disabled, and verify file validation, deterministic output and privacy. See [ADR 0023](adr/0023-private-offline-html.md).
