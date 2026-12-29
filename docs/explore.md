# Explore a synthetic app with bounded choices

Use Node 24, the frozen dependencies and matching Playwright Chromium headless shell. Start a dedicated synthetic app you control. Authorize all reads and interactions on that origin, keep its port under your control and isolate any server data per run. Never grant a production, admin or forwarding service, or one with state-changing GETs. The app's own scripts execute. The [app operating limits](app.md#operating-limits) apply, including the trusted local environment and disabled debug logging.

Save this example as `explore.json`:

```json
{
  "version": 1,
  "path": "/",
  "before": { "role": "heading", "name": "Reading desk" },
  "goal": { "role": "heading", "name": "Paper Moon saved" },
  "preserve": { "role": "status", "name": "Sand Atlas unchanged" },
  "choices": [
    { "role": "button", "name": "Save Paper Moon" },
    { "role": "link", "name": "Open shelf", "path": "/shelf" },
    { "role": "button", "name": "Show books" }
  ],
  "max_steps": 4,
  "require_reload": true
}
```

```sh
node src/explore.ts http://127.0.0.1:3000 explore.json
```

The separate grant must be exactly `http://127.0.0.1:PORT` (1024–65535, no leading zeros). Use a trusted regular UTF-8 JSON file up to 4096 bytes without BOM or final symlink. All fields are required; unknown and duplicate keys are invalid. Follow the [app path and name rules](app.md). Observations use exact accessible names and roles `heading`, `button`, `link`, `status` or `alert`. Give a status an explicit accessible name. Use 1–8 unique role/name choices after whitespace normalization. Only links take a path; they must be same-window anchors resolving exactly to that path on the grant.

The order of choices has no effect. For example, the desk might show only **Open shelf**, or require **Show books** to reveal it. On the shelf only **Save Paper Moon** should be available. The adapter checks the visible prerequisite and refuses an already visible goal. It checks `preserve` at the start, after each activation and after reload. At each decision it needs exactly one visible allowed control, enabled and unused. It rechecks the choice before releasing the pointer and requires a delivered click. Once the goal appears, the adapter reloads the current page once and checks both observations again. `max_steps` is an integer from 1 to 8 including reload; a budget of one cannot pass. `require_reload` must be `true`.

Inert and fully transparent elements do not count as visible. Use ordinary text or icons inside choices. The adapter checks for nested interactive controls at hover, pointer down and click. For descendants with an explicit role, only the single values `none`, `presentation`, `generic` and `img` are accepted. Other values, including role lists, make delivery unverified. Keep the pointer target in the light DOM: a shadow tree can hide the actual target from the event path. The adapter checks the hit location in Chromium before pressing and releasing the pointer. It rechecks the anchor destination before release and waits for the selected page to load before deciding again.

Each call uses fresh offline Chromium and one eight-second browser deadline including reload, plus teardown. Node serves bounded GETs under the app adapter's restrictions. Document requests are limited to entry, selected link destinations and reload. No crawling, provider calls, arbitrary input, selectors or scenario scripts. Use stable pages ready at load and immediately after interaction. Observations are snapshots and cannot prove causality or permanent storage.

## Evidence

`await exploreApp(origin, configPath)` from `src/explore.ts` returns the object printed by the command. For the longer branch:

```json
{
  "version": 1,
  "outcome": "pass",
  "evidence": { "completed_steps": 3, "reloaded": true }
}
```

`completed_steps` counts completed activations, excluding reload. `reloaded` records a completed reload, independently of its observations.

- `pass` (0): the newly observed goal survives reload with the invariant intact.
- `failure` (1): after an activation the sole visible named item in the preserved role has a different name, or the goal disappears on reload with the invariant intact and the prerequisite or last control visible again. Reserve that role for the independent item; the adapter cannot identify a replacement item beyond this convention.
- Invalid input (2): the API rejects and the command reports `Invalid app input` on stderr.
- `unverified` (3): insufficient evidence, including missing observations, ambiguous matches, blocked requests, repeated or unavailable choices, interrupted execution or exhausted budget.

Run `node --test --test-concurrency=1 tests/explore.test.ts` against self-contained synthetic fixtures. See [ADR 0032](adr/0032-bounded-choices.md).
