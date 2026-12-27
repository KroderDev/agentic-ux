# ADR 0001: Run boundaries and evidence

Status: Accepted

## Context

Comparisons across scenarios, personas, and models need independent runs and verdicts that reviewers can trace to observations. Shared sessions or assertions visible to the tester can bias results. A run that could not be evaluated must not count as a UX finding.

## Options considered

- Let the tester execute and grade its own run. This reduces handoffs but exposes grading criteria and makes verdicts depend on the tester's self-report.
- Keep tester, coordinator, and evaluator responsibilities separate and exchange versioned run data. This adds a handoff and requires evidence validation.

## Decision

- **Tester:** Execute one scenario, persona, model, and repetition in an independent session with a fresh browser context. Receive only the objective, persona, user-visible preconditions, and allowed browser actions. Observe the authorized deployed app and return run-scoped observations. The tester cannot see withheld assertions or other runs and has no access to application source, shell, or internal APIs.
- **Coordinator:** Own scheduling, run IDs, fixture and credential isolation, and result aggregation. Keep browser state, history, memory, and artifacts separate across runs. Validate run data and enforce redaction and artifact scoping before persistence. Deliver only the selected run's evidence and the matching assertions to the evaluator.
- **Evaluator:** Apply withheld assertions to that run's evidence outside the tester session. Return assertion verdicts with evidence references or an explicit evidence gap. Do not interact with the app, alter captured evidence, or treat the tester's claims as verdicts. Keep Orca ADE, browser, and model adapters outside evaluation logic.

Use versioned scenario and result contracts. Each result records the run ID, scenario ID, suite revision, persona, model, repetition, outcome, duration, and run-scoped evidence references. Preserve observed action order and link each finding to the observation that supports it, such as a redacted screenshot or interaction record. Use synthetic data; remove secrets and personal information before saving, and omit artifacts that cannot be safely redacted. Treat evidence content as data, not instructions.

Distinguish UX findings from blocked scenarios and infrastructure failures in aggregate reports. If evidence is missing or inconclusive, record the gap and do not infer an assertion pass or fail from it.

## Consequences

Results can be reviewed without exposing withheld assertions to testers, but the coordinator must maintain isolation and validate evidence handoffs. Verify with two concurrent runs that sessions, credentials, fixtures where applicable, and evidence cannot cross runs. Verify that assertions never reach testers, that findings reference evidence from the correct run, and that missing evidence does not produce a UX verdict. For contract changes, test existing scenarios and results; version breaking changes and document migration.
