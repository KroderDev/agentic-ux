# ADR 0032: Select a unique permitted control from the current page

Status: Proposed

## Context

Issue #71 needs one goal check across synthetic apps with different intermediate controls. Ordered journeys from [ADR 0028](0028-app-journeys.md) require the caller to predict the branch. A crawler or model would introduce more actions, data exposure and uncertainty than this check requires. A transient success message can also hide lost or unrelated state.

## Decision

Use a separate [version 1 exploration contract](../explore.md). The operator owns the independent origin grant, fixture state and meaning of the observations. Node chooses only the unique visible unused allowed control and stops rather than ranking ties. It shares the [authorized app](0022-owned-app.md) file, browser, request and delivery checks. Only selected links may move to declared paths. One browser deadline and step budget cover the entire run, including a mandatory final reload.

Require a fresh goal after delivered interaction and independently observe the preserved item throughout. Treat a changed sole named role or a return to recognizable prior UI after reload as negative evidence. Missing evidence stays unverified. The caller receives only version, outcome, activation count and reload flag and owns aggregation. No page data goes to a provider.

The composed event path can hide a nested control inside a closed shadow root. For exploration only, use Chromium's hit test before pointer down and release to require a light DOM target. A fixed adapter check returns only whether the root is the document. Reject unverifiable hits, including open shadow descendants, rather than attributing their actions to the host. Also inspect the hover, press and click paths because descendant roles can change during the gesture.

## Consequences

This favors reproducible checks on stable, purpose-built fixtures over general navigation. The operator must reserve a role for the independent item to distinguish a changed name from absence. Observations cannot establish causation. Existing app and visual callers need no migration. To roll back, stop invoking the exploration entry point and remove its contract and adapter. Verify with `node --test --test-concurrency=1 tests/app.test.ts tests/explore.test.ts tests/visual.test.ts`, including concurrent sessions, branch changes, stale choices, negative observations and blocked navigation.
