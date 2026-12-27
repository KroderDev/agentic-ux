# Installed CLI

Use Node 24 on POSIX in a fresh consumer directory. Download `agentic-ux-0.7.0.tgz` and `SHA256SUMS` from the [v0.7.0 release](https://github.com/KroderDev/agentic-ux/releases/tag/v0.7.0) into that directory. Verify the archive with GNU `sha256sum` and stop if verification fails. Supply a separate [v1 suite](contracts.md) containing synthetic data. The tarball contains the engine and schemas, not a suite or a browser.

```sh
sha256sum --check --strict SHA256SUMS &&
  npm init -y &&
  npm install --ignore-scripts --no-audit --no-fund ./agentic-ux-0.7.0.tgz
ux=./node_modules/.bin/agentic-ux
suite=/absolute/path/ux-test-suite
id=order-cancellation-smoke
"$ux" --version
"$ux" --help
"$ux" validate "$suite"
"$ux" list "$suite"
"$ux" plan "$suite" "$id"
```

The last three commands print JSON: validity, ordered IDs and the expanded plan respectively. A valid plan is not necessarily executable. Only `run` and `app` need Chromium. Explicitly install the matching headless shell using the local Playwright 1.66.1 binary:

```sh
./node_modules/.bin/playwright install --only-shell chromium
parent=$(mktemp -d)
"$ux" run "$suite" "$id" mock "$parent/first"
```

On a fresh Linux CI runner, use `./node_modules/.bin/playwright install --with-deps --only-shell chromium` to install system libraries too. Setup can require network access and permission to install OS packages. Use the same user and browser cache for installation and execution.

`run <suite> <experiment> <mock|llama|ollama> <new-directory>` runs the [reviewed cancellation schedules](pilot.md) in the reference shop. Smoke is mock only. Mock uses real browser sessions with scripted decisions. Local inference requires selecting `llama` or `ollama` explicitly and configuring `PILOT_ORIGIN`, `PILOT_MODEL`, `PILOT_REVISION`, `PILOT_BASELINE` and `PILOT_COMPARISON` per the [local inference instructions](pilot.md#opt-in-to-local-inference). Use only an authorized, dedicated loopback server. Review briefs before sending them. No provider is selected from the environment alone.

Each run directory contains private `batch/` evidence and `report/report.json`, `report/report.md` and `report/report.html`. The evaluator checks saved observations against withheld assertions independently of tester decisions. A `finish` stop is not a pass. Unrecognized assertion content can produce `unverified` even after a complete mock run.

## Offline analysis

```sh
"$ux" replay "$suite" "$id" "$parent/first/batch" "$parent/replayed"
"$ux" html "$parent/replayed/report.json" "$parent/view.html"
```

- `replay <suite> <experiment> <batch> <new-report-directory>` independently [re-evaluates evidence](reports.md) against the matching suite. It writes `report.json`, `report.md` and `report.html` directly in the new directory. Missing attempts stay absent.
- `html <report.json> <new.html> [second.json]` renders a validated [standalone report or compatible comparison](html.md). Use paths without `..` components.
- `matrix <suite> <experiment> <batch1> <batch2> [more...]` prints [provider matrix JSON](matrix.md) for 2–32 compatible batches. Smoke is excluded.

These operations require neither a browser nor a model. Use absolute paths or paths relative to the working directory. Use trusted, stable directories without symlinks and existing private parents. Keep evidence and reports outside suite input directories and replay outputs outside the source batch. Outputs must be new. Keep partial results private on failure and retry at a new path. Treat all evidence as untrusted and review artifacts before sharing.

## App and exit status

`agentic-ux app <origin> <config-json>` prints the [standalone app check](app.md) result. Supply an authorized IPv4 loopback HTTP origin and a v1 JSON file, never executable configuration.

- **0**: command completed. For `app` this requires `pass`. For batch commands inspect each outcome and stop: process success does not establish UX success. A blocked, failed or unverified scenario is distinct from a broken browser or provider. Offline analysis can successfully describe prior infrastructure failures.
- **1**: operation failed, including invalid suite or evidence, existing output, browser or provider errors during `run`, or a non-passing app result. If Chromium is missing, install the matching shell above. Inspect any saved report even when execution failed.
- **2**: usage error, including unsupported mode or invalid app input. Use exactly the positional arguments shown by `--help`.
