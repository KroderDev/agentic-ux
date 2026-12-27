# ADR 0006: Keep reference shop fixtures in the coordinator

Status: Proposed

## Context

[ADR 0001](0001-run-boundaries-and-evidence.md) requires independent runs, including retries. The reference shop needs mutable orders on the one loopback origin supported by the [isolated browser](0005-isolated-browser.md). The tester should encounter ordinary customer controls and should not learn which variant or assertions the coordinator selected.

## Options considered

- Reset one shared account between runs. This is simple for manual demos but cannot isolate concurrent mutations.
- Launch a separate server for every run. This isolates state but requires a separate origin and adapter configuration for each run.
- Share a server and namespace in-memory customers by the adapter's opaque run credential. This supports concurrent runs on one origin, with explicit credential and state lifetimes.

## Decision

Use one Node HTTP server bound to an ephemeral IPv4 loopback port. The coordinator owns it and calls `withSession` once per attempt. The shop allocates a fresh in-memory customer and Bearer credential, passes only the start URL and credential to the coordinator callback, and removes both access and state when that callback settles, including on browser setup failure. The coordinator closes the listener when all attempts finish. There are no HTTP fixture administration routes.

The browser adapter injects the credential only on the shop origin. The tester receives only the adapter's visible browser actions. GET and form POST responses return HTML directly; credentials, fixture selectors and assertions are not included in the page. The shop implements customer-visible behavior only and records no evidence.

## Consequences

Fixtures disappear on teardown and cannot resume across process restarts. Verify with [local browser tests](../reference-shop.md) that two active customers can change different orders independently, a retry starts clean and stale credentials fail after normal and failed setup paths. This is a checkout-only fixture; no packaged CLI or v1 document migration is needed. Reverting the fixture removes local shop integration without changing the browser adapter or the contracts.
