# Installed CLI

Use Node 24 on POSIX in a fresh consumer directory. Download `agentic-ux-0.9.0.tgz` and `SHA256SUMS` from the [v0.9.0 release](https://github.com/KroderDev/agentic-ux/releases/tag/v0.9.0) into that directory. Verify the archive with GNU `sha256sum` and stop if verification fails. Supply a separate [v1 suite](contracts.md) containing synthetic data for batch commands. The tarball contains the engine and schemas, not a suite or a browser.

```sh
sha256sum --check --strict SHA256SUMS &&
  npm init -y &&
  npm install --ignore-scripts --no-audit --no-fund ./agentic-ux-0.9.0.tgz
ux=./node_modules/.bin/agentic-ux
suite=/absolute/path/ux-test-suite
id=order-cancellation-smoke
"$ux" --version
"$ux" --help
"$ux" validate "$suite"
"$ux" list "$suite"
"$ux" plan "$suite" "$id"
```

The last three commands print JSON: validity, ordered IDs and the expanded plan respectively. A valid plan is not necessarily executable. Only `run`, `verify`, `app`, `explore` and `visual` need Chromium. Explicitly install the matching headless shell using the local Playwright 1.66.1 binary:

```sh
./node_modules/.bin/playwright install --only-shell chromium
parent=$(mktemp -d)
"$ux" run "$suite" "$id" mock "$parent/first"
```

On a fresh Linux CI runner, use `./node_modules/.bin/playwright install --with-deps --only-shell chromium` to install system libraries too. Setup can require network access and permission to install OS packages. Use the same user and browser cache for installation and execution.

`run <suite> <experiment> <mock|llama|ollama> <new-directory>` runs the [reviewed cancellation schedules](pilot.md) in the reference shop. Smoke is mock only. Mock uses real browser sessions with scripted decisions. Local inference requires selecting `llama` or `ollama` explicitly and configuring `PILOT_ORIGIN`, `PILOT_MODEL`, `PILOT_REVISION`, `PILOT_BASELINE` and `PILOT_COMPARISON` per the [local inference instructions](pilot.md#opt-in-to-local-inference). Use only an authorized, dedicated loopback server. Review briefs before sending them. No provider is selected from the environment alone.

Each run directory contains private `batch/` evidence and `report/report.json`, `report/report.md` and `report/report.html`. The evaluator checks saved observations against withheld assertions independently of tester decisions. A `finish` stop is not a pass. Unrecognized assertion content can produce `unverified` even after a complete mock run.

`verify <suite> <experiment> <mock|llama|ollama> <new-directory>` uses the same schedule, provider and path checks as `run` but requires reload evidence. A matching tester reload or a bounded coordinator check can confirm persistence. The command creates a private directory (0700) containing only `batch/`, checks execution errors through diagnosis and stays quiet on success. Use `diagnose` to inspect the outcome. Keep verified batches separate from `run` batches: v1 reports and `replay` apply only to `run`.

```sh
"$ux" verify "$suite" "$id" mock "$parent/verified"
"$ux" diagnose "$suite" "$id" "$parent/verified/batch"
"$ux" findings "$suite" "$id" "$parent/verified/batch" --markdown
```

## Offline analysis

```sh
"$ux" replay "$suite" "$id" "$parent/first/batch" "$parent/replayed"
"$ux" diagnose "$suite" "$id" "$parent/first/batch"
"$ux" html "$parent/replayed/report.json" "$parent/view.html"
```

- `replay <suite> <experiment> <batch> <new-report-directory>` independently [re-evaluates evidence](reports.md) against the matching suite. It writes `report.json`, `report.md` and `report.html` directly in the new directory. Missing attempts stay absent.
- `diagnose <suite> <experiment> <batch>` prints one [diagnosis](diagnose.md) for a matching cancellation plan and saved batch (v1 for `run`, v2 for `verify`). Compare declared stops with replayed outcomes, recorded states and missing observations. This cannot explain tester intent. Keep the entire output **custodian-only**: even counts and slot order can disclose outcomes to reviewers. Invalid evidence produces `Diagnosis failed` on stderr and no JSON.
- `findings <suite> <experiment> <batch> [--markdown]` prints [ranked findings](findings.md) from a verified batch as JSON or, with the flag, Markdown. Keep both formats custodian-only. Invalid evidence produces `Findings failed` on stderr.
- `capacities <suite> <experiment> <left> <right>` prints private [matched comparison JSON](capacities.md) for two verified non-smoke batch directories. Use distinct model revisions, disjoint attempts and matching provider, instructions and known temperatures. The comparison preserves missing positions and cannot prove model provenance. Invalid evidence produces `Capacity comparison failed` on stderr.
- `html <report.json> <new.html> [second.json]` renders a validated [standalone report or compatible comparison](html.md). Use paths without `..` components.
- `matrix <suite> <experiment> <batch1> <batch2> [more...]` prints [provider matrix JSON](matrix.md) for 2–32 compatible batches. Smoke is excluded.

These operations require neither a browser nor a model. Use absolute paths or paths relative to the working directory. Use trusted, stable directories without symlinks and existing private parents. Keep evidence and reports outside suite input directories and replay outputs outside the source batch. Outputs must be new. Keep partial results private on failure and retry at a new path. Treat all evidence as untrusted and review artifacts before sharing.

## Check an app or compare revisions

Start your own dedicated synthetic servers first. Each argument of the form `http://127.0.0.1:PORT` grants all reads and browser interactions on that origin. Use decimal ports 1024–65535 without leading zeros or a trailing slash. Keep control of each port, use safe GETs, isolate and reset server state, and disable debug logging. Scripts execute; offline Chromium and routed requests do not provide OS network confinement. See [operating limits](app.md#operating-limits).

Save an [app scenario](app.md) as `reading.json` in a trusted directory. Use a real regular file without symlinks, at most 4096 bytes of UTF-8 JSON. For example, with a baseline on port 3000 and a separately authorized candidate on 3001:

```sh
"$ux" app http://127.0.0.1:3000 reading.json
"$ux" visual http://127.0.0.1:3000 http://127.0.0.1:3001 reading.json
```

`app <origin> <config-json>` prints one result matching the scenario version. Version 1 supports an optional click. Version 2 runs 1–8 ordered fill, press, scroll or activate steps and reports `completed_steps` instead of `activated`. An interrupted journey stays `unverified`.

`explore <origin> <configPath>` uses the same file restrictions with a [bounded choice configuration](explore.md). For example, run `"$ux" explore http://127.0.0.1:3000 choices.json`. Exploration uses no model or shell. It activates only a unique eligible choice and counts any required reload against the 1–8 step budget. It prints sanitized JSON. Invalid input prints `Invalid app input` on stderr without JSON.

`visual <baselineOrigin> <candidateOrigin> <configPath>` requires distinct grants and one v1 or v2 scenario. It prints one [version 1 comparison](visual.md) of final viewports at 390 × 720 and 1280 × 720. Each revision runs twice per width with only its own grant. Passing screenshots stay in memory. A separate blank offline browser decodes them; Node checks repeatability and counts differing RGBA pixels. Neither app receives screenshots. Output omits page text and images. Keep rendering conditions consistent. Matching samples can miss intermittent or offscreen changes, and changed pixels alone cannot establish a UX regression.

## Exit status

- **0**: command completed. `app` and `explore` require `pass`; `visual` requires two `identical` views. Inspect each batch outcome and stop. Valid offline analysis succeeds even when it reports findings or prior infrastructure failures.
- **1**: invalid suite or evidence, existing output, browser or provider errors during `run` or `verify`, `app` failure or unverified result, `explore` failure, or a conclusive `visual` comparison with changed pixels. Inspect any saved report even when execution failed.
- **2**: usage error, unsupported mode or invalid app, exploration or visual input. Use exactly the positional arguments shown by `--help`. Blank or missing arguments to `diagnose`, `visual` or the four new commands give usage guidance. Invalid visual input prints `Invalid visual input` on stderr without JSON.
- **3**: `explore` is `unverified`, or at least one `visual` view is `unstable` or `unavailable` (`changed_pixels: null`), even if the other changed. Check browser installation and journey prerequisites before retrying.
