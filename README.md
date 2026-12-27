# agentic-ux

This repository is the CLI foundation for a multi-agent UX testing engine. The CLI currently prints help and version information. Scenario execution, browser control and model integrations are outside this bootstrap. No credentials are needed.

## Try it locally

Use Node.js 24 with npm and a POSIX shell. Enable Corepack if needed (`corepack enable pnpm`). From the repository root, check that `pnpm --version` reports the `packageManager` pin, `11.25.0`.

```sh
pnpm install --frozen-lockfile
pnpm build
node dist/cli.js --help
node dist/cli.js --version
```

`agentic-ux` with no arguments, `-h` or `--help` prints usage. `-v` or `--version` prints the version from `package.json`. Both exit with status 0. Unknown or extra arguments exit with status 2 and direct you to help on stderr.

See [v1 contracts](docs/contracts.md) for suite inputs, run results, schema verification and compatibility.

## Verify changes

- `pnpm check` runs strict TypeScript checks, Prettier and CLI and contract tests.
- `pnpm test:coverage` writes `coverage/lcov.info` and enforces 95% line, 90% branch and 90% function coverage for `src/`.
- `pnpm smoke` builds and packs the CLI, installs the tarball offline with npm in a temporary directory outside the checkout, then checks the installed help and version commands, schema inventory and checksums.

See [Contributing](CONTRIBUTING.md) and [Automation](docs/automation.md) for review and release checks.
