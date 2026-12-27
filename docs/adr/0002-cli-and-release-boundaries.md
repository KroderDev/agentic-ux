# ADR 0002: Verify the packaged CLI and release through GitHub

Status: Proposed

## Context

Local users and CI need the same executable and exit codes. Tests against a source checkout can miss packaging errors. Reviewing a CLI change should not require a provider account, publishing credentials or access to an application.

## Options considered

A source-only command avoids a build but requires consumers to reproduce the development environment. A compiled CLI adds a build step and lets CI exercise a self-contained package. Manual tags avoid bot permissions but make it easy to diverge from the version shown by the CLI.

## Decision

Use TypeScript, Node.js 24 and a pinned pnpm toolchain. Test the packaged executable outside the checkout and read its version from the package metadata. Run PR checks with read-only access. Keep coverage upload on trusted pushes to `main`. Release Please uses the repository token as `github-actions[bot]` to propose version and changelog changes, then tags the reviewed release after a maintainer merges the PR.

## Consequences

The contributor checks include a package smoke test. The first release introduces no migration. A GitHub release does not publish to a package registry. The built-in token limits follow-on runs; maintainers must verify the release PR head as described in [repository automation](../automation.md).
