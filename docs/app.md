# Check a separately served synthetic app

Use this checkout command with Node 24, the frozen dependencies and the matching Playwright Chromium headless shell. Start your own dedicated synthetic app separately. Confirm that you own the listener and authorize **all** reads and browser interactions on that origin. Keep the port under your control for the entire check. For example, if your app at `http://127.0.0.1:3000` shows a reading list and a button that changes the heading, save this as `reading.json`:

```json
{
  "version": 1,
  "path": "/",
  "before": { "role": "heading", "name": "Reading list" },
  "activate": { "role": "button", "name": "Save for later" },
  "after": { "role": "heading", "name": "Saved for later" }
}
```

```sh
node src/app.ts http://127.0.0.1:3000 reading.json
```

The first argument must be exactly `http://127.0.0.1:PORT`, decimal 1024–65535 without leading zeros or a trailing slash. The second must name a regular file in a trusted local directory, no final symlink, at most 4096 bytes of UTF-8 JSON without BOM. No unknown or duplicate keys. Only `activate` may be omitted, for a read-only observation without a click.

- `path` starts with `/` and has at most 256 characters. Use `/` or slash-separated segments of ASCII letters, digits, underscores, hyphens and dots. No leading dots, empty segments, escapes, queries or fragments. A trailing slash is allowed.
- Observations accept `heading`, `button`, `link`, `status` or `alert`. Activation accepts `button` or `link`. Use a unique visible match by role and exact case-sensitive accessible name (Playwright whitespace normalization applies). Names contain 1–120 UTF-16 code units without control characters, unpaired surrogates or surrounding whitespace. Visible text alone need not supply an accessible name.

## Version 2: a short journey

Use the same command, grant, file limits, path grammar and observation targets. Replace the version 1 `activate` field with a required `steps` array of 1–8 actions. For example, on a page where Tab moves from Title to Save for later and a local submit handler updates the heading:

```json
{
  "version": 2,
  "path": "/",
  "before": { "role": "heading", "name": "Reading list" },
  "steps": [
    {
      "action": "fill",
      "target": { "role": "textbox", "name": "Title" },
      "sample": "title"
    },
    {
      "action": "press",
      "target": { "role": "textbox", "name": "Title" },
      "key": "Tab"
    },
    {
      "action": "press",
      "target": { "role": "button", "name": "Save for later" },
      "key": "Space"
    }
  ],
  "after": { "role": "heading", "name": "Saved for later" }
}
```

- `fill` accepts only `sample: "title"`. It focuses one editable text or search input (including the implicit searchbox role), dispatches a cancelable synthetic `beforeinput` without data, rechecks the original control, replaces its value with `Paper Moon`, dispatches synthetic `input` and verifies the value. These events are untrusted and do not simulate typing or native validation. No passwords, arbitrary values or selectors.
- `press` requires the named textbox, button or link to already have focus and receive the key directly. Keys: `Tab`, `Shift+Tab`, `Enter` and `Space`. Tab in either direction must move focus to another element; blur to the document body does not count. Closed shadow trees are unsupported. Enter on a link requires a browser click. For local forms, handle the submit event with `preventDefault()` and update the page in JavaScript. Server submissions are blocked.
- `{"action":"scroll","pixels":500}` sends a downward wheel movement of 1–720 whole pixels. The viewport itself must move down; scrolling a nested panel alone does not count.
- `{"action":"activate","target":{"role":"button","name":"Save for later"}}` requires a browser click. Both versions wait for the control to become enabled and require it to remain uniquely identifiable after pointer down. Clicking a button's child text counts.
- `{"action":"activate","target":{"role":"link","name":"Details"},"path":"/details"}` requires a same-window anchor resolving exactly to the grant plus `path`, a browser click and observed navigation to that exact URL.

The example succeeds with this result:

```json
{
  "version": 2,
  "outcome": "pass",
  "evidence": {
    "before": true,
    "completed_steps": 3,
    "afterChecked": true,
    "after": true
  }
}
```

`completed_steps` counts the observed prefix in order. A missing prerequisite or interrupted action stops the journey as `unverified` even if the final heading is already present. Only a completed final observation can yield `failure`.

## Results

`await checkApp(origin, configPath)` from `src/app.ts` returns the same object the command prints. Expected for the version 1 example:

```json
{
  "version": 1,
  "outcome": "pass",
  "evidence": {
    "before": true,
    "activated": true,
    "afterChecked": true,
    "after": true
  }
}
```

`before` confirms the precondition. `activated` requires a browser-generated click observed on the selected control. It does not establish causality. If the control disappears on pointer down or the event cannot be observed, the result is `unverified`. Names that become empty under Playwright whitespace normalization are invalid.

`afterChecked` distinguishes an actual final observation from a missing one. `pass` means the final match was visible (exit 0); `failure` means a completed check on a visible application body did not find the visible match (exit 1). `unverified` means insufficient evidence, for example missing prerequisites, ambiguous matches, blocked routed requests, outstanding reads, navigation timeout or unavailable Chromium (exit 1). Invalid input rejects with `Invalid app input` (command: stderr, exit 2). No traces, screenshots or page strings are included. The caller owns scenario provenance and aggregation.

## Operating limits

Each check starts fresh offline Chromium at 1280 × 720. Launch has 5 seconds, initial navigation 3 seconds, individual UI waits 1.5 seconds and the browser run an 8-second cancellation deadline, plus teardown. After the final wait, a fresh visibility read must succeed. Use small, deterministic apps with stable states; a snapshot cannot establish causality or detect later asynchronous changes.

Only intercepted main-frame GETs matching the exact grant and path grammar are fetched by Node, without forwarding browser headers, credentials or cookies. Limit: 32 requests, eight at once, 1 MiB each. Serve direct HTTP 200, uncompressed UTF-8 HTML and local CSS, JavaScript, JSON, plain text, common images or WOFF2 assets with correct MIME types. Redirects and content dispositions are rejected. The adapter replaces response headers and imposes a sandbox policy. Frames, popups, server form submissions, workers, sockets and downloads are unsupported; browser-blocked features may have no effect on the observation.

Use an isolated, trusted local environment with Playwright and Node debug logging off, no listening proxy on loopback port 1 and no sensitive data. The app's scripts execute. These controls are not OS network confinement or a defense against hostile servers, browser exploits or local port takeover. Never grant an admin service, a forwarding endpoint or an app with state-changing GETs. The operator owns server isolation, fixture resets and server logs. Use only synthetic data, including in names and filenames.

Run `node --test --test-concurrency=1 tests/app.test.ts` for self-contained local checks. See [ADR 0022](adr/0022-owned-app.md) and [ADR 0028](adr/0028-app-journeys.md).
