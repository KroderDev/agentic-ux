# ADR 0008: Restrict tester decisions to synthetic shop actions

Status: Proposed

## Context

[ADR 0001](0001-run-boundaries-and-evidence.md) separates acting from grading. The tester needs enough visible context to choose actions without receiving withheld checks, fixture controls or unrestricted browser access. A model can return malformed output, claim completion early or never respond.

## Options considered

Passing browser tools and rendered text directly to a model supports more tasks but exposes arbitrary content and gives the model control of locators. Replaying a script prevents meaningful choices. A closed vocabulary restricts the demo to one scenario while making every operation and recorded field reviewable.

## Decision

The coordinator selects a brief from the same validated snapshot used for planning, provisions an isolated customer and browser per attempt, and supplies a trusted transport function. The loop sends only selected brief fields and copies of the [recognized observations](0007-scripted-evidence.md) and recent actions. It validates usage and one action per response, owns browser calls and stops waiting at its deadline. Only the coordinator receives the full ordered trace. A stop is never a verdict.

## Consequences

The projection depends on the reference shop wording. Unknown UI can leave gaps. Transport code is trusted to isolate requests and report usage honestly; a local deadline cannot undo submitted work or enforce remote billing. Verify the [demo and limits](../tester.md) with concurrent sessions and a late provider. This checkout-only API introduces no CLI or v1 document migration. Reverting it leaves the fixed script and plans usable.
