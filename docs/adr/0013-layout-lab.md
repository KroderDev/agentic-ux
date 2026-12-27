# 0013. Measure layout in an independent Chromium lab

Status: Proposed

## Context and options

Tester reports cannot reliably distinguish visual instability from interaction feedback. Geometry snapshots alone miss movement that reverses between samples. Adding instrumentation to the [browser adapter](0005-isolated-browser.md) would expand its responsibilities and couple the check to authenticated scenarios.

## Decision

The checkout coordinator owns an optional synthetic lab. It starts a fresh offline browser context and process for each control, supplies only fixed in-memory HTML and drives a real disclosure click. A trusted observer collects browser shift entries and geometry over the action sequence independently of condition labels. Neither the page nor measurements cross the tester boundary defined in [ADR 0001](0001-run-boundaries-and-evidence.md).

The versioned lab output contains fixed labels, fixture digest, numeric measurements, input flags and rule IDs. Bound entry detail and report unavailable metrics explicitly. Keep the report separate from scenario evidence and grading.

## Consequences and verification

Fresh processes cost startup time. The lab can isolate a known regression but cannot characterize deployed pages or real users. Run the [four controls and tests](../layout.md) to verify measured movement, input exclusion, responsive overflow and missing capability. Existing contracts and packaged commands require no migration. Remove the optional runner and its tests to roll back.
