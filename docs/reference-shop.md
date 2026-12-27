# Reference shop

The reference shop is a local, in-memory site for exercising order cancellation through the [isolated Chromium adapter](adr/0005-isolated-browser.md). It uses only synthetic data and makes no external requests. [ADR 0006](adr/0006-reference-shop-fixture-ownership.md) defines fixture ownership.

## Local launch and shutdown

From the checkout root with Node.js 24 and the pinned pnpm:

```sh
pnpm install --frozen-lockfile
node --test tests/shop.test.ts
```

Use `pnpm exec playwright install --only-shell chromium` first if the pinned headless shell is missing. The test command starts the shop on an available `127.0.0.1` port, provisions sessions, exercises all five variants through Chromium and closes the browser and listener. Run only the normal flow with `node --test --test-name-pattern='signed-in customer' tests/shop.test.ts`. Both commands can be repeated without resetting anything manually.

To launch only the HTTP listener and see its origin, run the following, then press Ctrl+C to close it:

```sh
node --input-type=module -e 'import { startShop } from "./src/shop.ts"; const shop = await startShop(); console.log(shop.origin); process.once("SIGINT", () => shop.close());'
```

Visiting that origin directly shows **Sign in required**. Signed-in access requires a coordinator-created session using the browser adapter.

## Coordinator API

1. Call `await startShop()` from `src/shop.ts`. Create `createBrowserAdapter({ origin: shop.origin, artifactRoot })` with an existing private artifact directory.
2. Call `shop.withSession(variant, (session) => run(session, coordinate))`, where `run` is the function returned by `createBrowserAdapter`. Each call starts with a fresh customer and hands `{ startUrl, token }` to the coordinator callback. Await the entire browser run inside that callback; fixture access ends when it settles. Call `withSession` again for every retry.
3. Give the tester only actions bound to `ui.read()`, `ui.click(role, name)` and `ui.reload()`. Keep the token, variant selection and fixture API in the coordinator. After all runs settle, call `await shop.close()` in `finally` and clean up the coordinator's artifact directory.

## Controls and variants

The **Your orders** page uses a table with order number, item, status and actions. In the normal flow the synthetic customer sees two similar Canvas tote bag orders: UX-1042 (natural) and UX-1043 (sand). Both start **Pending**. Use the button named **Cancel order UX-1042**, then read the table and reload to verify both orders. Pending named rows each have their own native submit button; cancelled rows have no cancel button. The POST returns the updated table directly and sets a GET history entry so reload reads current orders without resubmitting the cancellation.

These selectors and descriptions are for the coordinator, not tester prompts:

| Variant | What the shop shows |
| --- | --- |
| `correct` | Cancelling UX-1042 changes it to **Cancelled** and leaves UX-1043 **Pending**. Both statuses persist on reload. |
| `ambiguous` | Both rows show **Unavailable** for the order number and the same item description. **Cancel order in row 1** and **Cancel order in row 2** work, but neither identifies UX-1042. |
| `non-persistent` | Cancelling UX-1042 shows **Cancelled** in the immediate response. Refresh restores **Pending**; UX-1043 stays **Pending**. |
| `wrong-order` | Cancelling UX-1042 instead changes UX-1043 to **Cancelled**, leaving UX-1042 **Pending**. The wrong change persists on reload. |
| `blocked` | The page shows **Sign in required** and exposes no order controls. |
