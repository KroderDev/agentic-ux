# Scripted cancellation

From a trusted checkout with Node.js 24 and the pinned pnpm, run:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
node src/scripted.ts
node src/scripted.ts non-persistent
```

The checkout command starts the [loopback shop](reference-shop.md), runs one fresh Chromium session and closes both. No suite directory, model, keys or separate server are needed. Leave Playwright debug logging disabled. The optional argument selects a fixture; the same script reads the visible orders, clicks the exact button for UX-1042 if identifiable and pending, reads again, then reloads and reads once more.

## Inspect the evidence

Stdout is a JSON object with `run_id`, `stop` and `artifactDir`. Open `run.json` in that directory under `.runs/`. Each execution gets a new UUID and directory. The file contains `stop`, a [v1 result](contracts.md#run-results) and an `evidence` map. Follow each ordered `result.observations[].evidence_ref` within that file to a UTC timestamp and `state` for that step. For example, `{"target":"cancelled","other":"pending"}` means UX-1042 appeared cancelled and UX-1043 appeared pending. A blocker replaces unavailable state. An interrupted step records an attempt, not proof that the action took effect.

| Fixture | After click (target, other) | After reload | Stop |
| --- | --- | --- | --- |
| `correct` (default) | cancelled, pending | cancelled, pending | `completed` |
| `non-persistent` | cancelled, pending | pending, pending | `completed` |
| `wrong-order` | pending, cancelled | pending, cancelled | `completed` |
| `ambiguous` | No click | No reload | `ambiguous-orders` |
| `blocked` | No click | No reload | `sign-in-required` |

These are observations, not grades. Missing sign-in yields `blocked`, browser errors yield `infrastructure_failure`, and other stops yield `unverified` with no findings. Unrecognized rows or an already cancelled target stop the script (`unrecognized-ui`, `target-unavailable`). Browser errors and time limits exit 1; invalid arguments or setup/storage failures also exit 1 with a generic message. A zero exit does not imply a UX pass.

## Limits and ownership

`runScripted({ shop, browser, artifactRoot, variant, maxSteps, timeoutMs })` in [src/scripted.ts](../src/scripted.ts) accepts a running shop and its shared adapter configured for the same existing private artifact root. The caller closes the shop after all attempts. The last three options are optional. Positive integer budgets default to three steps and 15,000 ms (maximum 2,147,483,647 ms). Inspect, cancel with observation, and reload with observation each cost one step. A larger budget never extends the script. `step-limit` stops before the next step. `time-limit` covers browser startup and actions; teardown and writing evidence can take additional time. Startup failures can leave no observations.

The command uses a private POSIX directory and owner-only files. Keep `.runs/` local and delete it when finished. See [ADR 0007](adr/0007-scripted-evidence.md) for the data policy. Run `node --test tests/scripted.test.ts` to exercise isolation, limits and redaction.
