# Compare two authorized app revisions

Serve two dedicated synthetic apps on separate ports you control. Authorize **all** reads and browser interactions on both origins for the duration of the check. Use Node 24, frozen dependencies and the matching Playwright Chromium headless shell. Save one [app scenario](app.md) as `reading.json` (version 1 or 2). For example, if the apps are on ports 3000 and 3001:

```sh
node src/visual.ts http://127.0.0.1:3000 http://127.0.0.1:3001 reading.json
```

The baseline comes first. Each grant must be exactly `http://127.0.0.1:PORT`, decimal 1024–65535 without leading zeros. The adapter validates both distinct grants and loads the file once before making requests. `await compareVisual(baselineOrigin, candidateOrigin, configPath)` from `src/visual.ts` returns the same JSON object as the command. For example, if a solid 5 × 7 patch changes only at the narrow width:

```json
{
  "version": 1,
  "views": [
    { "width": 390, "height": 720, "status": "changed", "changed_pixels": 35 },
    { "width": 1280, "height": 720, "status": "identical", "changed_pixels": 0 }
  ]
}
```

At each width the adapter runs baseline, candidate, baseline, candidate in sequence. Each run starts fresh offline Chromium at device scale factor 1. It captures just the final viewport after the journey passes. A separate blank offline browser decodes the four PNGs in memory. Node checks the decoded dimensions, repeatability and changed pixel count. Neither target receives any captures. The command saves no screenshots and prints no page text, image metadata or filenames.

- `unavailable` means a run lacked passing evidence or a usable capture, or comparison failed. Examples include interrupted clicks, failed observations, rejected routed requests and outstanding reads.
- `unstable` means at least one revision rendered different pixels across its two successful runs. Both inconclusive statuses have `changed_pixels: null` and take precedence over any changes at the other width (exit 3).
- Otherwise each position with any different RGBA channel counts once. Any positive count means `changed` (exit 1); two `identical` views mean exit 0. Invalid input rejects the API call; the command prints `Invalid visual input` to stderr and exits 2 without JSON.

## Limits

All [app operating limits](app.md#operating-limits) apply separately to each run. Only the current grant is active. The eight runs each have an 8-second cancellation deadline including capture (5-second launch, 3-second navigation and 1.5-second individual waits). Each of up to two decoder browsers has 5 seconds to launch and 3 seconds for setup and comparison. Allow up to 80 seconds of browser budgets plus file access, scheduling and teardown; this is not a hard process timeout.

Use trusted scripts, isolated synthetic fixtures, safe GETs and a controlled local environment with debug logging off. You own server state, resets and logs. Browser isolation does not reset a shared backend or provide OS network confinement. Keep fonts, browser and rendering environment consistent. Two matching samples can miss intermittent differences, offscreen changes or later updates. A render change alone says nothing about UX quality.

Verify with `node --test --test-concurrency=1 tests/visual.test.ts tests/app.test.ts`. See [ADR 0029](adr/0029-visual-comparison.md).
