# Scoped accessibility and keyboard observer

From the checkout root with Node.js 24 and the pinned pnpm version:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
node src/keyboard.ts
node --test tests/keyboard.test.ts
```

The command emits one version 1 JSON report to stdout. It runs both optional capabilities by default. Pass `--names-only` or `--keyboard-only` to select just one; the other reports `unavailable` with `not-requested`. No URL, selector, or page source is accepted. Valid invocations exit zero when they emit a report, including reports with violations or unavailable capabilities; read the outcomes rather than the exit code. Invalid arguments exit 2.

The fixture revision is `keyboard-fixtures-v1`. Change the revision when changing fixtures or their expected behavior. Each case gets a fresh headless Chromium process and nonpersistent context. Cases run serially: clean then defect at 390×720, then clean and defect at 1280×720. The pages are fixed in-memory HTML: there is no web server or sign-in, page requests are aborted, a restrictive content security policy blocks external resources, and service workers are disabled. Keep Playwright diagnostics off when collecting evidence.

| Rule              | Affected controls                      | Clean example                                                                         | Defect example                                                                                                                      |
| ----------------- | -------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `control-name`    | `target` button and `quantity` textbox | Both have a programmatic name                                                         | The target remains named; the quantity textbox has an empty name                                                                    |
| `keyboard-target` | `target` button                        | Tab reaches `entry`, `other`, then `target`; Enter changes the target's pressed state | Focus stays on `entry` through four Tab and four Shift+Tab events; the visible, enabled, named target is not reachable in the probe |

Name checks use role and computed accessible-name matching for the two scoped controls. They record name presence, not the name itself or its quality. The keyboard probe starts at document focus, uses real Chromium keyboard input without forced focus or pointer actions, and sends at most eight navigation keys and one Enter. The defect cancels Tab at the entry control and excludes the target from sequential focus. The result is based on the browser observations, not the fixture's metadata. Each trace entry records the key and an allowlisted focus alias; any unrecognized element is `other`. Reports contain no page text, raw DOM, locator diagnostics, or browser handles.

An unavailable browser or fixture session produces `unavailable` with `browser-unavailable`. If a running probe cannot establish a precondition, observe activation, or distinguish a barrier from budget exhaustion, the result is `inconclusive`. Neither condition is a violation. The focused tests exercise real Chromium at both sizes, observe a missing browser using an empty cache directory, and check that private text and element IDs are withheld. A separate test gives `observeKeyboard(page)` a longer route where focus advances but the target is beyond the forward Tab budget. This yields `inconclusive`, not a focus barrier.

This checkout-only observer is for a trusted coordinator. Keep the fixture variants and report out of tester inputs. It covers only name presence and one bounded keyboard route in headless Chromium. It does not assess WCAG conformance, screen reader behavior, focus visibility, or other keyboard paths, browsers, or assistive technologies. See [ADR 0014](adr/0014-independent-accessibility-observer.md).
