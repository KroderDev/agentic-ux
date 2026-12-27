# Layout lab

Run from a checkout with Node.js 24 and the pinned pnpm version:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
node src/layout.ts
node --test tests/layout.test.ts
```

The command prints one JSON object. `version: 1` identifies this lab report and its rules. `fixtureRevision` is the lowercase SHA-256 digest of the exact UTF-8 HTML passed to Chromium. `measurements` contains four serial runs, each in a new browser and offline context with requests aborted and service workers blocked. The fixture lives in memory. The command takes no URL, source or credentials.

## Reading the controls

| Viewport (CSS px) | Condition | Target y before → after | Final overflow | Expected findings |
| --- | --- | --- | --- | --- |
| 390 × 720 | clean | 0 → 0 | 0 | none |
| 390 × 720 | delayed-content | 0 → 120 | 110 | `horizontal-overflow`, `unexpected-shift` |
| 1280 × 720 | clean | 0 → 0 | 0 | none |
| 1280 × 720 | delayed-content | 0 → 120 | 0 | `unexpected-shift` |

The trusted coordinator calls `const finish = await observeLayout(page)` on the static document, performs the actions and calls `await finish()` once before closing the browser. Keep the page and observer outside tester tools. The observer requires a persistent `#target` and no navigation. It receives no condition label.

After initial paint the runner allows Chromium's 500 ms recent-input interval to expire because viewport setup can affect attribution. Readiness uses consecutive animation frames to allow a paint between mutation and sampling. The window starts after baseline geometry, without replaying older entries. The delayed case reveals a 500 × 120 block above the target. After a paint, both cases click a native disclosure via Playwright, moving a footer below the target. After another paint the observer samples final geometry, drains pending entries and disconnects. This fixed sequence excludes startup and later changes.

## Rules and limits

- `horizontal-overflow`: final document root scroll width exceeds its client width by more than 1 CSS px, allowing rounding noise. Both snapshots include the nonnegative difference, inner viewport dimensions and viewport-relative target rectangle. This check misses transient overflow and inner scrolling regions.
- `unexpected-shift`: sum the browser's `layout-shift` values with `hadRecentInput: false` over the window. Flag `score > 0.01` to ignore small movements. Keep the first 16 entries in order with only value and input flag; `count` and score cover all entries. A real click produces an excluded entry even in the clean control. Recent input indicates proximity, not proof of cause.
- When `PerformanceObserver` or `layout-shift` support is absent, `shifts` is `{"status":"unsupported"}`. Geometry still applies; a missing score is unknown, never a zero or a pass.

These are local thresholds for the pinned Chromium headless shell. Rendering and scores can vary by environment. The narrow viewport does not emulate a device. This short lab sum uses no CLS session windows or field population and cannot establish field CLS. See [ADR 0013](adr/0013-layout-lab.md).
