# ADR 0003: Publish independent, immutable document schemas

Status: Proposed

## Context

[ADR 0001](0001-run-boundaries-and-evidence.md) requires reviewable run evidence and separation of withheld checks. Authors and the engine need to agree on valid inputs without a running browser, network access or a shared checkout.

## Options considered

TypeScript-only validation would tie authors to the engine. A schema bundle with shared references reduces repetition but requires consumers to resolve the bundle. Independent Draft 7 schemas repeat small definitions and let each consumer validate one document offline.

## Decision

Ship independent schemas and SHA-256 checksums in the [packaged CLI](0002-cli-and-release-boundaries.md). Compile only trusted local schemas with Ajv. Parse YAML with `yaml` and normalize the narrow Markdown format before schema validation. Keep filename, ID and evidence relationships in the engine. The evaluator and coordinator retain the responsibilities in ADR 0001. Their checks cannot be replaced by document validation.

## Consequences

The validators are internal to the checkout; only schemas and checksums accompany the executable. Ajv and yaml are pinned development dependencies until a packaged command consumes the validators. `pnpm check` exercises document behavior and independent results; `pnpm smoke` verifies the installed contracts. Follow the [compatibility policy](../contracts.md#compatibility) for changes: preserve released versions, migrate explicitly and retain original inputs and results for rollback. The first publication accepts the current suite unchanged.
