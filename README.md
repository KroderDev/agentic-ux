# agentic-ux

Validate a local UX suite, list its IDs and plan an experiment offline. These commands do not execute runs, launch a browser, contact a model or require credentials.

## Try it locally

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

Use [the private HTML view](docs/html.md) to filter planned slots, inspect evidence references and compare compatible reports offline.

Use the [provider matrix](docs/matrix.md) to compare whole-attempt durations, token counters and outcomes across saved batches of the same plan.

Run `node src/compare.ts baseline.json candidate.json` for an [offline regression comparison and CI example](docs/comparison.md). Repeated new probe failures gate; pilot success changes are advisory.

Use [offline calibration](docs/calibration.md) to replay benchmark scores from independent captures and measure precision, recall, false alarms, evidence coverage and repeatability. Human agreement and cost require additional review data.

## Coding agent skills

Follow the [installation and review guide](docs/execution-skills.md) to copy either text-only skill into a project. `agentic-ux-run` includes a small synthetic suite for a mock pilot. `agentic-ux-review` checks evidence after reload and explains regression decisions. Both use a trusted engine checkout.

## Browser diagnostics

Use [the local app adapter](docs/app.md) to check a synthetic application you control. Grant its exact loopback origin separately from the JSON file describing the expected role, accessible name and optional button or link activation.

Run `node src/todomvc.ts ../ux-test-suite "$dist"` after [downloading the pinned TodoMVC distribution](docs/todomvc.md). Offline Chromium sessions check which task changed and whether the list survives a refresh at 390 and 1280 CSS pixels.

Run `node src/layout.ts` for the [layout lab](docs/layout.md). It compares stable and delayed content at 390 and 1280 CSS pixels, records target geometry and horizontal overflow, and excludes shifts close to a click from the lab score.

Run `node src/keyboard.ts` for [keyboard and accessible name checks](docs/keyboard.md). The probe follows focus with Tab and Shift+Tab and verifies activation with Enter. The report distinguishes violations, inconclusive observations and unavailable checks.

## Verify changes

Install the matching Chromium headless shell for tests with `pnpm exec playwright install --only-shell chromium` after installing dependencies. Repeat after Playwright updates. On Linux, CI includes `--with-deps` to install system libraries. The packaged CLI needs no browser.

- `pnpm check` runs strict TypeScript checks, Prettier and all tests, including [browser isolation](docs/adr/0005-isolated-browser.md) against synthetic loopback servers.
- `pnpm test:coverage` writes `coverage/lcov.info` and enforces 95% line, 90% branch and 90% function coverage for `src/`.
- `pnpm smoke` builds and packs the CLI, extracts it with `tar` outside the checkout, installs production dependencies offline from the pnpm store and links the package locally. It checks the installed help, version, synthetic plan, schema inventory and checksums.

See [Contributing](CONTRIBUTING.md) and [Automation](docs/automation.md) for review and release checks.
