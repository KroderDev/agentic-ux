# ADR 0014: Run scoped accessibility and keyboard observers independently

Status: Proposed

## Context

[Issue #13](https://github.com/KroderDev/agentic-ux/issues/13) calls for optional accessibility and keyboard evidence. [ADR 0001](0001-run-boundaries-and-evidence.md) and [ADR 0008](0008-restricted-tester.md) keep held-out assertions and browser internals outside the tester. Completing a tester action is not evidence that a keyboard user could perform the same action.

## Options

- Add browser powers to the tester. This reuses its session but exposes more browser state and lets the tester influence the evidence path.
- Add a general accessibility auditor. This is broader than the requested checks and would require another dependency or a larger rule implementation.
- Run a coordinator-only checkout observer with a fixed fixture matrix. This trades breadth for repeatable observations and a small evidence surface.

## Decision

Use the fixed matrix. The coordinator can select independent name and keyboard capabilities on fixed, in-memory clean and defective fixtures. Use fresh Chromium processes and contexts serially. Determine name presence from role and accessible-name matching, and observe focus and activation after bounded real keyboard input. Classify from observations, distinguishing insufficient evidence and unavailable capabilities from detected violations.

Only emit a versioned report with fixture provenance, scoped rule and control aliases, bounded focus order and categorical observations. The coordinator owns the report; the tester receives neither fixture variants nor probe access or output. See [the observer guide](../keyboard.md) for reproduction and limitations.

## Consequences

Tests run the checkout command with real Chromium and verify the known defect and clean controls at both viewport sizes, the probe bounds, missing browser, capability selection, and evidence redaction. This observer uses the existing development dependency and introduces no migration to the packaged CLI, scenarios, or result contract. Removing the observer removes only the checkout capability. These checks do not establish WCAG conformance.
