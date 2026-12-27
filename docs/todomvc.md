# Run the local TodoMVC deployment probe

This checkout-only command exercises the `complete-task` v1 case from [ux-test-suite #32](https://github.com/KroderDev/ux-test-suite/pull/32) against the [pinned TodoMVC JavaScript ES5 distribution](https://github.com/tastejs/todomvc/tree/ff43b02e59dfa604386bb382034b2cd07c2bcd8a/examples/javascript-es5/dist) (MIT). You need Node 24, the checkout's dependencies, Playwright Chromium installed for this checkout, and a separate checkout of the suite containing the case.

## Download the distribution separately

Run this Bash snippet with GitHub CLI access. It writes only the required assets to a new temporary directory outside the checkout. Keep the directory free of other entries.

```bash
dist=$(mktemp -d)
pin=ff43b02e59dfa604386bb382034b2cd07c2bcd8a
for asset in app.js base.css base.js controller.js helpers.js index.css index.html model.js store.js template.js view.js; do
  gh api -H 'Accept: application/vnd.github.raw+json' \
    "repos/tastejs/todomvc/contents/examples/javascript-es5/dist/$asset?ref=$pin" \
    > "$dist/$asset" || break
done
```

From the engine checkout, point the probe at the suite root and the downloaded directory:

```bash
node src/todomvc.ts /path/to/ux-test-suite "$dist"
```

The probe verifies that the directory has exactly the 11 named regular files, each at most 64 KiB, and checks each SHA-256 against the manifest in `src/todomvc.ts`. It serves those same verified bytes through Playwright interception on `https://todomvc.invalid`. Each viewport gets a new offline Chromium context. Service workers and WebSockets are blocked, and everything outside the exact asset URLs is rejected, including the `learn.json` request from `base.js`. No server is needed.

## Interpret the JSON

Stdout is one versioned JSON object. It identifies the app commit, the suite's resolved case revision, the scenario, and the scripted persona and model identifiers. Each viewport run has a unique ID, CSS viewport dimensions, elapsed milliseconds, an outcome and reason, and evidence gaps. Each observation links to an entry in that run's evidence map. Entries contain the list classification, the target and untouched checkbox states, and `targetFirst` for a populated setup. Missing, reordered or already checked tasks block the scenario before any toggle.

The script starts from an observed empty list, enters `Pack lunch` and `Water plants` through the visible input, verifies that both are unchecked, and checks only `Pack lunch`. It observes both rows before and after completion and after a full refresh at `390 × 720` and `1280 × 720`. A structurally recognized empty list after refresh is `fail` with `empty-after-refresh`, while missing or unrecognized UI is `blocked` with an evidence gap. A browser failure is reported separately. Failures observed in the scenario and blocked runs are JSON outcomes, not process errors. Invalid inputs and infrastructure failures have a nonzero exit status.

The probe uses fixed visible UI steps and a small set of DOM observations for this pin. It does not run model inference, compare visual layouts, or assess task completion beyond the scripted observations. The pinned edition uses an in-memory store, so loss on full reload is a legitimate finding for this build and not by itself a product bug. The JSON contains no screenshots, task labels, filesystem paths, or browser diagnostics. For the decision and rollback, see [ADR 0020](adr/0020-pinned-local-todomvc-probe.md).

## Reference observation

With [ux-test-suite v0.6.0](https://github.com/KroderDev/ux-test-suite/tree/25e984386ecde5865d758ac31cae01449704db18) the case revision was `6c741433c05e9d381dddd656645d074938fea781b1f143a38fe8f3315667bf13`. Both widths started with the requested two pending tasks in order. Only the target was checked immediately after the click (2/2). After one reload, both lists were visibly empty (`empty-after-refresh`, 2/2), so neither met the persistence criterion. All eight observation stages were available. Recheck the fixed steps and criteria manually before interpreting any other case revision.
