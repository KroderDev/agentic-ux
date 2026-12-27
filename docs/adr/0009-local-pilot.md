# ADR 0009: Run the cancellation pilot through a local chat server

Status: Proposed

## Context

The [restricted tester](0008-restricted-tester.md) needs a real decision source for a small, reproducible experiment. The [offline plan](0004-offline-planning.md) identifies slots, but it neither pins inference settings nor identifies individual executions. CI must remain independent of inference hardware, accounts and model downloads.

## Options considered

Hosted chat would require credentials and disclosure outside the machine. Embedding inference would tie the checkout to native libraries and model installation. A separate loopback server leaves model provisioning and server trust with the operator while letting CI exercise the HTTP boundary with a stub.

## Decision

Use an opt-in source command with two temperatures on one declared model revision. The coordinator validates the entire fixed matrix, selects briefs from that snapshot, runs one fresh shop and browser session per attempt and saves private projected traces with separate planned and attempt IDs. A deterministic provider exercises the same schedule in tests.

The trusted adapter sends one constrained chat request per decision to an explicit IPv4 loopback port. It accepts only bounded responses and transport usage. The tester validates actions against current state. Neither server nor tester sees the plan, withheld checks or other attempts. The evaluator owns verdicts under [ADR 0001](0001-run-boundaries-and-evidence.md).

## Consequences

The operator must verify the actual server, model, template, isolation and logging. Local inference time and usage cannot establish hosted cost or human usability. Follow the [pilot guide](../pilot.md) to verify settings, failures and the mock matrix. Attempt files are internal evidence, not a new result contract. Removing the checkout command leaves packaged commands, suites and v1 results usable without migration.
