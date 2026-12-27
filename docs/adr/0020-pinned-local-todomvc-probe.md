# ADR 0020: Probe a pinned TodoMVC distribution offline

Status: Accepted

## Context

Issue #42 needs a repeatable check of an externally maintained app using the v1 `complete-task` case. A synthetic page cannot establish behavior for the external app. Using the public demo or a local server would introduce a network dependency or a listening service and broaden the scope of the check.

## Decision

Use the unmodified MIT-licensed TodoMVC JavaScript ES5 distribution at one commit. Operators acquire the files separately. A checkout-only Node command owns the pin, the byte limits and digests, and the browser boundary. It serves only verified bytes in memory through Playwright interception on a synthetic origin. Each viewport uses fresh offline Chromium storage with service workers and socket traffic blocked. The suite owns the case definition; the command uses the existing `loadSuite` and `caseRevision` interfaces for provenance. The probe owns the fixed browser steps and the allowlisted evidence projection, following [ADR 0007](0007-scripted-evidence.md).

## Consequences

This trades broader browser and deployment coverage for reproducible observations on one specific build. Updating the dependency requires a deliberate pin and digest review. A recognized empty list after refresh is a scenario finding; unavailable or unrecognized UI and browser failures are reported separately. Synthetic offline Playwright tests check the boundary without downloading upstream assets, and an operator can reproduce external-app observations using [the local run instructions](../todomvc.md).

The versioned JSON is specific to this checkout command. There is no published CLI or suite contract migration. Rollback removes the local command, tests, and usage documentation; it requires no changes to the suite loader or existing results.
