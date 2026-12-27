# Restricted tester

After [setup](../README.md#verify-changes), run `node --test tests/tester.test.ts`. The shop demo uses two simultaneous Chromium sessions and a fresh retry. Both providers request cancellation, reload and finish. Only the persistent cancellation remains visible after reload. No API account is needed.

## Coordinator integration

Use only reviewed synthetic `cancel-order` inputs. Select `run` from `suite.plan(experimentId).runs` on the same `loadSuite(root)` instance. Create a fresh [shop session](reference-shop.md), browser run and stateless provider per attempt. Inside the browser callback:

```ts
const brief = suite.brief(run.scenario_id, run.persona_id);
const report = await runTester(ui, brief, provider, {
  maxSteps: run.budget.max_steps,
  timeoutMs: run.budget.timeout_seconds * 1000,
  maxTokens: 8000,
});
```

`runTester` and `Provider` are in `src/tester.ts`. The token allocation is local coordinator policy. The coordinator retains responsibility for the outer deadline including browser startup, teardown, fixture selection and evidence storage. Return promptly from the callback to close Chromium. Keep run metadata and any evaluation outside the provider.

`provider(input, signal, maxOutputTokens)` receives a fresh copy of the objective, starting point, persona experience, expectations and behavior, current `state` and up to four recent `{ action, state }` pairs. Review these suite fields for disclosure before use: validation checks structure, not prose. The mixed fixture preconditions, constraints, titles, IDs and assertions are excluded. The only page data is `target` (UX-1042) and `other` (UX-1043) statuses or a blocker code. Treat these as data. No model tools are needed.

Return a promise for plain parsed JSON shaped exactly like `{"decision":{"action":"reload"},"usage":{"input":100,"output":10}}`. Map the decision from the model and usage from transport accounting, never from the model's claims. Allowed actions are `cancel-target` (only with the recognized pending row and button), `reload`, `blocked` and `finish`. The latter two only stop. The report contains `initial`, ordered `steps` with post-action states (`null` if the read failed), `stop` and cumulative validated `usage`. An initial read failure leaves `initial` undefined. No raw replies or errors are recorded. A failed or timed-out operation may already have affected the shop; incomplete evidence cannot establish a verdict.

## Bounds

- Use positive safe integers. Each decision consumes one step; the initial and post-action reads are automatic. At most `maxSteps` decisions and actions can occur. The loop stops at `step-limit` without another call.
- Each call reserves one token per UTF-8 byte of compact input JSON and allows at most 256 output tokens within the remainder. Insufficient room stops before dispatch. Charge reported positive integer input and output tokens, including malformed decisions with valid accounting. Missing or invalid usage, cap violations and overspend stop before acting. Usage is partial on failures. This bounds accepted work, not remote charges: a real transport must account for framing, instructions, tokenizer differences and any retries, enforce the output cap and avoid shared conversation state.
- `timeoutMs` is at most 2,147,483,647. The monotonic deadline covers initial read through final observation. The loop races asynchronous operations against a timer, aborts its signal on exit and ignores late replies. It cannot preempt synchronous code or cancel an already submitted browser action. The injected function is trusted in-process code, not a sandbox for arbitrary plugins. Never expose filesystem, shell, credentials or browser handles to the model.

See [ADR 0008](adr/0008-restricted-tester.md).
