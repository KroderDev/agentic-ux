# ADR 0005: Isolate synthetic shop sessions in Chromium

Status: Proposed

## Context

[ADR 0001](0001-run-boundaries-and-evidence.md) requires independent tester sessions. The local shop needs real rendering, credentials and mutable state without giving a tester arbitrary browser or fixture access.

## Options considered

Sharing a browser saves startup time but requires shared lifecycle management. A process and fresh nonpersistent context per run cost more but make cancellation and cleanup independent. Continuing intercepted requests would let Chromium follow unchecked redirects. Fetching one hop at a time costs buffering but lets us reject redirects before the next request.

## Decision

The coordinator creates one `createBrowserAdapter({ origin, artifactRoot, concurrency })` from `src/browser.ts` for a dedicated HTTP(S) test origin and an existing private directory. Its returned `run({ startUrl, token, signal, timeoutMs }, coordinate)` rejects excess work immediately (default two active runs). The coordinator provisions a unique synthetic fixture and opaque bearer token per run outside the browser. Concurrent token reuse is rejected. Keep privileged operations off this origin and never reflect credentials into the UI.

Only the trusted coordinator callback receives `{ ui, artifactDir }`. Bind tester tools to `ui.read()` for rendered body text, `ui.click("button" | "link", name)` for exact accessible names and `ui.reload()`. Treat text as untrusted data. The adapter creates a unique empty directory and records no evidence. The coordinator owns redaction, retention and removal. Browser errors are generic. Keep Playwright debug logging off.

Match parsed scheme, hostname and effective port before forwarding any request with the run token. Fetch via Playwright with zero redirects and reject all 3xx responses. Direct Chromium traffic points to an unused loopback proxy port with loopback bypass disabled. Require HTML documents, sandbox them to disallow popups and downloads, and block frames, workers and WebSockets. This targets small, trusted synthetic applications with untrusted page content; it is not a network sandbox for hostile sites.

## Consequences

The adapter closes Chromium before returning capacity on success, failure, cancellation or deadline (default 180 seconds including startup). Closing the browser invalidates retained actions but cannot terminate arbitrary coordinator code. The coordinator must cancel its own outstanding work. Use direct HTML responses rather than redirect-based flows.

Playwright is a pinned development dependency. [Install the headless shell](../../README.md#verify-changes) and run `node --test tests/browser.test.ts` to check simultaneous sessions, origin restrictions and teardown. Offline planning, packaged commands and v1 documents need no migration. Reverting this adapter removes only checkout functionality.
