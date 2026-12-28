# ADR 0030: Expose journeys, visual comparison and diagnosis through the installed CLI

Status: Proposed

## Context

Issue #61 needs the same evidence from a verified release archive as from a checkout. Shipping separate binaries would duplicate argument handling and make it easier for exit codes and privacy guarantees to diverge.

## Decision

Extend the [installed CLI](../cli.md) with `diagnose` and `visual`. Keep `app` for both scenario versions. The CLI checks argument counts and canonical app configuration paths, prints one unchanged JSON result and reports generic errors. The [diagnosis module](0026-offline-stop-diagnosis.md) owns offline replay and projection. Only the custodian receives its output, including aggregate counts.

The operator owns the synthetic servers and grants. The [app adapter](0028-app-journeys.md) owns each journey. The [visual comparator](0029-visual-comparison.md) owns separate grants, memory-only captures, separate offline decoding, Node pixel comparison and status precedence. Its shared exit mapping distinguishes inconclusive evidence (3) from confirmed change (1), invalid input (2) and agreement (0).

## Consequences

Existing commands, v1 scenarios and saved evidence need no migration. Consumers opting into comparison must handle exit 3. To roll back, return callers to v1 app checks and stop invoking the new commands before reinstalling the prior release.

Verify with `node --test --test-concurrency=1 tests/cli.test.ts` and `pnpm smoke`. Smoke checks the exact archive inventory before extraction and runs the installed binary outside the checkout, including diagnosis without Chromium and comparison on two owned loopback ports.
