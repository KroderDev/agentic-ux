# agentic-ux

Plan UX experiments, run isolated Chromium sessions against the synthetic shop and review the evidence offline. The installed CLI can also run a browser journey against an authorized local app and compare the final view across two revisions.

## Run one experiment

Use Node.js 24 and an empty POSIX project. Download `agentic-ux-0.9.0.tgz` and `SHA256SUMS` from the [GitHub release](https://github.com/KroderDev/agentic-ux/releases/tag/v0.9.0). Check the archive before installing it. Set `SUITE` to a trusted checkout of [ux-test-suite](https://github.com/KroderDev/ux-test-suite) outside the project.

```sh
sha256sum --check --strict SHA256SUMS &&
  npm init -y &&
  npm install --ignore-scripts --no-audit --no-fund ./agentic-ux-0.9.0.tgz &&
  ./node_modules/.bin/playwright install --only-shell chromium &&
  ./node_modules/.bin/agentic-ux verify "$SUITE" order-cancellation-smoke mock ./first-run
```

`verify` requires a fresh reload before a cancellation can pass. Keep `first-run` private and use a new directory for each run. The mock checks the workflow without model credentials.

Inspect the recorded stop and the observed order state offline:

```sh
./node_modules/.bin/agentic-ux diagnose "$SUITE" order-cancellation-smoke ./first-run/batch
./node_modules/.bin/agentic-ux findings "$SUITE" order-cancellation-smoke ./first-run/batch --markdown
```

Expect one `pass`, a `finish` stop, a `tester` confirmation showing `target-only` and no findings. With a local model, the coordinator can also confirm a change. Inspect `confirmation` for the source; `pass_after_reload` counts tester reloads only.

For the original immediate policy and an HTML report, use `run` with a different output directory. Keep the two policies separate. See the [CLI guide](https://github.com/KroderDev/agentic-ux/blob/v0.9.0/docs/cli.md) for installation, exit codes, larger plans, `capacities` comparisons, replay and `explore` on authorized local apps.

## Build from source

Use Node.js 24 with npm and a POSIX shell. Enable Corepack if needed (`corepack enable pnpm`). From the repository root, check that `pnpm --version` reports the `packageManager` pin, `11.25.0`.

```sh
pnpm install --frozen-lockfile
pnpm build
node dist/cli.js --help
node dist/cli.js --version
```

`agentic-ux` with no arguments, `-h` or `--help` prints usage. `-v` or `--version` prints the version from `package.json`. Both exit with status 0. Unknown or extra arguments exit with status 2 and direct you to help on stderr.

## Plan an experiment

With the [v1 suite](https://github.com/KroderDev/ux-test-suite) checked out beside this repository, run:

```sh
node dist/cli.js validate ../ux-test-suite
node dist/cli.js list ../ux-test-suite
node dist/cli.js plan ../ux-test-suite order-cancellation
```

To try a synthetic suite without another checkout, run this after building:

```sh
suite=$(mktemp -d)
node --input-type=module -e 'import { writeSuite } from "./tests/suite.ts"; writeSuite(process.argv[1])' "$suite"
node dist/cli.js validate "$suite"
node dist/cli.js list "$suite"
node dist/cli.js plan "$suite" search
```

Each command validates all four [v1 input directories](docs/contracts.md#suite-inputs). Each must be nonempty and contain only regular UTF-8 documents of its kind. Use a stable local directory without symlinks. Other root entries are ignored. Pair every scenario with assertions and reference existing scenarios and personas from every experiment.

Success writes one JSON object to stdout and exits 0. `validate` returns `{"valid":true}`. `list` returns sorted ID arrays under `scenarios`, `personas` and `experiments`. `plan` returns `version: 1`, `suite_revision`, `experiment_id` and `runs`. Each example produces 12 runs in scenario, persona, model and one-based repetition order. Each run contains `run_id`, `scenario_id`, `persona_id`, `model`, `repetition` and `budget` (`max_steps: 20`, `timeout_seconds: 180`). Run IDs repeat for identical selected inputs. See [ADR 0004](docs/adr/0004-offline-planning.md) for revision and ID rules.

Invalid inputs, unknown experiments and plans exceeding 10,000 runs exit 1 with a suite-relative diagnostic on stderr. See [v1 contracts](docs/contracts.md) for schemas and compatibility.

## Reference shop

The checkout includes a [synthetic loopback shop](docs/reference-shop.md) for isolated browser sessions. The guide describes the cancellation controls, fixture lifecycle and local verification commands.

After installing Chromium as below, run `node src/scripted.ts` to cancel an order and record both statuses before and after reloading. See the [scripted runner guide](docs/scripted.md) for variants, limits and private evidence. No model keys are required.

Run `node src/reference-matrix.ts ../ux-test-suite` with the [reviewed suite](docs/reference-matrix.md) to compare clean and defective versions of cancellation, search, cart correction, returns navigation and email preferences. The JSON report links each finding to a browser observation and lists checks missing evidence.

Run `node --test tests/tester.test.ts` for the [restricted tester demo](docs/tester.md) with deterministic providers and independent Chromium sessions.

The [order-cancellation pilot](docs/pilot.md) runs twelve isolated attempts by default. Choose a one-attempt mock smoke check or a four-attempt persona or model configuration comparison with the optional experiment ID. CI uses a synthetic suite and deterministic decisions. Local inference with llama.cpp or [Ollama](docs/pilot.md#ollama) requires explicit settings and a separate invocation.

Generate [offline evidence reports](docs/reports.md) from an existing pilot batch to compare observed task success and tester friction in JSON and Markdown.

Use [offline stop diagnosis](docs/diagnose.md) to check whether tester declarations match the order states, which successes persisted through an observed reload and where evidence is missing.

For [verified cancellation pilots](docs/diagnose.md#version-2-output), a pass requires a fresh reload in the same session after the last cancellation. A coordinator can perform this check within the original budget without asking the model for another decision.

Use [ranked findings](docs/findings.md) to triage verified batches offline. Each finding links its severity and confidence to the affected slots and specific observations in the same JSON and Markdown ranking.

Set `PILOT_INSTRUCTIONS=v2` for a local pilot to try the revised stop instructions. The [control results](docs/pilot.md#stop-instructions-fresh-control-and-opt-in-runs) show why a matching declaration and confirmation after reload are separate measures. The default remains v1.

Use [the private HTML view](docs/html.md) to filter planned slots, inspect evidence references and compare compatible reports offline.

Use the [provider matrix](docs/matrix.md) to compare whole-attempt durations, token counters and outcomes across saved batches of the same plan.

Use [matched model comparisons](docs/capacities.md) to pair two verified batches by persona, model slot and repetition. The local exercise shows how identical pass counts can hide different stopping behavior.

Run `node src/compare.ts baseline.json candidate.json` for an [offline regression comparison and CI example](docs/comparison.md). Repeated new probe failures gate; pilot success changes are advisory.

Use [offline calibration](docs/calibration.md) to replay benchmark scores from independent captures and measure precision, recall, false alarms, evidence coverage and repeatability. Human agreement and cost require additional review data.

## Coding agent skills

Follow the [installation and review guide](docs/execution-skills.md) to copy either text-only skill into a project. `agentic-ux-run` includes a small synthetic suite for a mock pilot. `agentic-ux-review` checks evidence after reload and explains regression decisions. Both use a trusted engine checkout.

## Browser diagnostics

Use [the local app adapter](docs/app.md) to check a synthetic application you control. Grant its exact loopback origin separately from the JSON scenario. Version 1 supports a single optional activation. Version 2 supports up to eight steps, including fixed sample input, keyboard actions, scrolling and navigation to a named destination.

Use [bounded exploration](docs/explore.md) when the next control depends on the current page. The adapter selects a unique visible choice from an unordered list, checks that an independent item stays unchanged and requires the goal to survive a reload.

Use [visual comparison](docs/visual.md) to repeat the same journey against two authorized local builds at 390 and 1280 CSS pixels. Only stable, successful journeys produce a changed-pixel count. A visual difference alone does not establish a usability problem.

Run `node src/todomvc.ts ../ux-test-suite "$dist"` after [downloading the pinned TodoMVC distribution](docs/todomvc.md). Offline Chromium sessions check which task changed and whether the list survives a refresh at 390 and 1280 CSS pixels.

Run `node src/layout.ts` for the [layout lab](docs/layout.md). It compares stable and delayed content at 390 and 1280 CSS pixels, records target geometry and horizontal overflow, and excludes shifts close to a click from the lab score.

Run `node src/keyboard.ts` for [keyboard and accessible name checks](docs/keyboard.md). The probe follows focus with Tab and Shift+Tab and verifies activation with Enter. The report distinguishes violations, inconclusive observations and unavailable checks.

## Verify changes

Install the matching Chromium headless shell for tests with `pnpm exec playwright install --only-shell chromium` after installing dependencies. Repeat after Playwright updates. On Linux, CI includes `--with-deps` to install system libraries. The installed `run`, `app` and `visual` commands use Chromium. Planning and offline review work without the browser binary.

- `pnpm check` runs strict TypeScript checks, Prettier and all tests, including [browser isolation](docs/adr/0005-isolated-browser.md) against synthetic loopback servers.
- `pnpm test:coverage` writes `coverage/lcov.info` and enforces 95% line, 90% branch and 90% function coverage for `src/`.
- `pnpm smoke` builds and packs the CLI and exercises it outside the checkout. It checks the package contents, browser setup, synthetic run and offline review.

See [Contributing](CONTRIBUTING.md) and [Automation](docs/automation.md) for review and release checks.
