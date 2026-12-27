# ADR 0022: Check an operator-authorized loopback app

Status: Proposed

## Context

Issue #47 needs a repeatable browser observation of a separately served application. [ADR 0020](0020-pinned-local-todomvc-probe.md) checks fixed offline files and cannot observe that deployment. Letting the scenario supply a URL or executable steps would delegate the operator's authority to the input.

## Decision

The operator supplies one exact IPv4 loopback HTTP grant separately and owns the synthetic server and its fixtures. The checkout adapter accepts a versioned path, accessible observations and at most one activation. Following [ADR 0005](0005-isolated-browser.md), it owns a fresh browser and teardown. Instead of continuing browser requests or following redirects, it fulfills bounded, matching GETs from Node while Chromium is offline. This sacrifices authenticated and multi-origin workflows for an inspectable read boundary. The caller receives only a versioned outcome and boolean evidence; unavailable observations stay distinct from a checked negative result.

## Consequences

The adapter changes response policies and assumes trusted application code and local infrastructure. It cannot certify production behavior or isolate server state. [Usage and limits](../app.md) describe the grant and evidence. Verify with `node --test --test-concurrency=1 tests/app.test.ts`, including overlapping runs and owned loopback request logs. Existing packaged commands, scenarios and results require no migration. Rollback removes this checkout adapter, tests and usage guide and requires callers to stop invoking it.
