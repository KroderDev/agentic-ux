# ADR 0028: Observe bounded journeys on authorized apps

Status: Proposed

## Context

Issue #59 needs keyboard, form, scrolling and navigation checks across several actions. [ADR 0022](0022-owned-app.md) limits version 1 to one optional click. Checking only a final heading could credit an action that never reached its control. Accepting scripts or arbitrary input would give the scenario more authority than it needs.

## Decision

Keep the operator's separate loopback grant, synthetic fixture ownership and existing browser and GET budgets. The checkout adapter accepts [version 2](../app.md) with one to eight ordered actions using named controls, one fixed sample, four keys, bounded downward scrolling and explicit destinations for link activation. It verifies delivery and movement in Chromium. Version 2 permits local form handlers in the sandbox while `form-action 'none'` blocks submission and the request adapter still rejects non-GETs.

Native fill can insert text after a handler changes the field to a password and stops event propagation. Instead the adapter dispatches synthetic input events and checks the original editable field after `beforeinput` before replacing its text. This trades trusted typing semantics for control over insertion. Pointer activation rechecks uniqueness between down and up. Keyboard delivery uses the original event path rather than a retargeted host, and Tab requires a different focused element at key release.

The caller receives the completed prefix length and observation flags, never page data or action arguments. Interrupted journeys remain unverified. Only an observed unmet final expectation is a failure. This favors conservative results over supporting unstable controls and cannot establish causality. The caller owns aggregation.

## Consequences

Version 1 inputs and results remain supported without migration. To opt in, replace the optional activation with required steps and read `completed_steps` instead of `activated`. Rollback requires returning callers to version 1 before removing version 2 support. Verify both contracts with `node --test --test-concurrency=1 tests/app.test.ts`, including simultaneous sessions, blocked destinations, interrupted actions and local request logs.
