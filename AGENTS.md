# AGENTS.md

## Purpose

Develop the multi-agent UX testing engine. The engine runs scenarios against a deployed application and aggregates results for comparison across scenarios, personas, and models. The test documents live in [ux-test-suite](https://github.com/KroderDev/ux-test-suite).

## Execution boundaries

- Run each scenario, persona, model, and repetition in an independent session. Start with a fresh browser context and keep history, memory, test credentials, and artifacts separate for each run. Isolate test fixtures by run when a scenario modifies data.
- Give the agent its objective, persona, user-visible preconditions, and allowed browser actions. Keep application source code, shell and internal API access, and other agents' context outside the session.
- Keep global state and result aggregation in the coordinator. Evaluate withheld assertions outside the agent's context.
- Restrict navigation to the authorized test environment. Use synthetic data and redact secrets or personal information before saving evidence.

## Integrations and reporting

- Use a versioned contract for scenarios and results. Keep Orca ADE, model, and browser adapters separate from evaluation logic.
- Record the scenario ID, suite revision, persona, model, outcome, duration, and evidence references for each run. Report UX findings, blocked scenarios, and infrastructure failures as distinct outcomes.
- When changing contracts or isolation, check compatibility with existing scenarios and verify that two concurrent runs maintain independent state.

## Initial state

The repository starts with these instructions. Document setup and verification commands when an implementation is available.
