# ADR 0018: Keep development types aligned with the Node runtime

Status: Proposed

## Context

The grouped development update in #20 proposed Node 26 declarations while [ADR 0002](0002-cli-and-release-boundaries.md) targets Node 24. Newer declarations could let code use APIs missing from the supported runtime.

## Decision

Adopt TypeScript 7 and Prettier 3.10 as pinned development tools. Keep `@types/node` on the supported runtime major and review its major upgrades together with Node. Keep automatic minor and patch updates enabled.

## Alternatives and consequences

Upgrading the runtime just to match the types would change the supported CLI environment. Freezing all declaration updates would miss fixes. With the chosen policy, runtime upgrades require an explicit type update. Verify compiler changes with the packaged CLI smoke test as well as type checking and browser tests.
