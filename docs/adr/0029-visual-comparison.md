# ADR 0029: Compare stable final viewports in memory

Status: Proposed

## Context

Issue #60 needs comparable evidence across two authorized revisions at narrow and wide widths. Comparing encoded screenshots can count metadata differences. One sample per revision cannot distinguish a change from varying output. Saving images adds an evidence retention and disclosure burden.

## Decision

Reuse the [owned app boundary](0022-owned-app.md) and [journey executor](0028-app-journeys.md). The operator grants two distinct loopback origins and owns synthetic server isolation. The adapter validates both before requests, retains one private scenario snapshot and runs each journey with only its own grant. Only passing runs can supply viewport PNGs to the comparator.

At each width collect two independent samples per revision sequentially. Decode in a separate blank offline Chromium context with Canvas rather than adding a PNG dependency or exposing the other revision to page scripts. Require four usable samples and exact within-revision agreement before counting RGBA differences. Return only [versioned aggregate results](../visual.md). Unavailable evidence and instability take precedence over changes.

## Consequences

Up to ten browser launches trade latency for isolation and bounded concurrent memory use. Exact comparisons are sensitive to rendering noise; they cannot diagnose UX regressions. Existing app scenarios and `checkApp` results need no migration. Rollback removes the comparison entry points, package inventory entry and capture path after callers stop using them. Verify with `node --test --test-concurrency=1 tests/visual.test.ts tests/app.test.ts`, including held requests, interrupted actions, independent sessions and a known pixel count.
