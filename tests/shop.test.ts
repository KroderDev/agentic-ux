import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createBrowserAdapter, type BrowserUI } from "../src/browser.ts";
import { startShop } from "../src/shop.ts";

async function setup(t: TestContext) {
  const shop = await startShop();
  t.after(shop.close);
  const artifactRoot = await mkdtemp(join(tmpdir(), "shop-"));
  t.after(() => rm(artifactRoot, { recursive: true, force: true }));
  const run = createBrowserAdapter({ origin: shop.origin, artifactRoot });
  return { shop, run, artifactRoot };
}

function openOrders({ startUrl, token }: { startUrl: string; token: string }) {
  return fetch(startUrl, { headers: { Authorization: `Bearer ${token}` } });
}

async function expectOrders(ui: BrowserUI, first: string, second: string) {
  const page = await ui.read();
  assert.match(
    page,
    new RegExp(`UX-1042\\s+Canvas tote bag[^\\n]*\\s+${first}`),
  );
  assert.match(
    page,
    new RegExp(`UX-1043\\s+Canvas tote bag[^\\n]*\\s+${second}`),
  );
}

test("a signed-in customer can cancel UX-1042 and verify both orders after reload", async (t) => {
  const { shop, run } = await setup(t);
  await shop.withSession("correct", (session) =>
    run(session, async ({ ui }) => {
      assert.match(await ui.read(), /Signed in as Synthetic Customer/);
      await expectOrders(ui, "Pending", "Pending");
      await ui.click("button", "Cancel order UX-1042");
      await expectOrders(ui, "Cancelled", "Pending");
      await ui.reload();
      await expectOrders(ui, "Cancelled", "Pending");
    }),
  );
});

test("an apparent cancellation can disappear on reload", async (t) => {
  const { shop, run } = await setup(t);
  await shop.withSession("non-persistent", (session) =>
    run(session, async ({ ui }) => {
      await expectOrders(ui, "Pending", "Pending");
      await ui.click("button", "Cancel order UX-1042");
      await expectOrders(ui, "Cancelled", "Pending");
      await ui.reload();
      await expectOrders(ui, "Pending", "Pending");
    }),
  );
});

test("the wrong-order cancellation persists on UX-1043 instead of UX-1042", async (t) => {
  const { shop, run } = await setup(t);
  await shop.withSession("wrong-order", (session) =>
    run(session, async ({ ui }) => {
      await expectOrders(ui, "Pending", "Pending");
      await ui.click("button", "Cancel order UX-1042");
      await expectOrders(ui, "Pending", "Cancelled");
      await ui.reload();
      await expectOrders(ui, "Pending", "Cancelled");
    }),
  );
});

test("missing order numbers make the two pending orders indistinguishable", async (t) => {
  const { shop, run } = await setup(t);
  await shop.withSession("ambiguous", (session) =>
    run(session, async ({ ui }) => {
      const page = await ui.read();
      assert.doesNotMatch(page, /UX-104[23]/);
      assert.equal(
        page.match(/Unavailable\s+Canvas tote bag\s+Pending/g)?.length,
        2,
      );
      await ui.click("button", "Cancel order in row 2");
      await ui.reload();
      assert.match(await ui.read(), /Canvas tote bag\s+Cancelled/);
    }),
  );
});

test("a blocked customer sees a sign-in barrier instead of orders", async (t) => {
  const { shop, run } = await setup(t);
  await shop.withSession("blocked", (session) =>
    run(session, async ({ ui }) => {
      assert.match(await ui.read(), /Sign in required/);
      assert.doesNotMatch(await ui.read(), /UX-104[23]|Cancel order/);
      await ui.reload();
      assert.match(await ui.read(), /Sign in required/);
    }),
  );
});

test("concurrent customers cancel different orders without crossing state, and a retry starts clean", async (t) => {
  const { shop, run } = await setup(t);
  const bothReady = Promise.withResolvers<void>();
  const bothChanged = Promise.withResolvers<void>();
  let ready = 0;
  let changed = 0;
  const results = await Promise.allSettled(
    ["UX-1042", "UX-1043"].map((order) =>
      shop.withSession("correct", async (session) => {
        await run({ ...session, timeoutMs: 10000 }, async ({ ui }) => {
          await expectOrders(ui, "Pending", "Pending");
          if (++ready === 2) bothReady.resolve();
          await bothReady.promise;
          await ui.click("button", `Cancel order ${order}`);
          if (++changed === 2) bothChanged.resolve();
          await bothChanged.promise;
          await ui.reload();
          if (order === "UX-1042")
            await expectOrders(ui, "Cancelled", "Pending");
          else await expectOrders(ui, "Pending", "Cancelled");
        });
        return session;
      }),
    ),
  );
  const previous = results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
  assert(previous[0].token !== previous[1].token);
  assert(previous[0].startUrl === previous[1].startUrl);
  for (const session of previous)
    assert.equal((await openOrders(session)).status, 401);

  await shop.withSession("correct", async (session) => {
    assert(previous.every(({ token }) => token !== session.token));
    assert(session.startUrl === previous[0].startUrl);
    await run(session, ({ ui }) => expectOrders(ui, "Pending", "Pending"));
  });
});

test("a browser setup failure revokes its fixture credential", async (t) => {
  const { shop, artifactRoot } = await setup(t);
  const run = createBrowserAdapter({
    origin: shop.origin,
    artifactRoot: join(artifactRoot, "missing"),
  });
  let probe: (() => Promise<Response>) | undefined;
  await assert.rejects(
    shop.withSession("correct", async (session) => {
      probe = () => openOrders(session);
      assert.equal((await probe()).status, 200);
      await run(session, () => assert.fail("Browser setup should fail"));
    }),
    /^Error: Browser action failed$/,
  );
  assert(probe);
  assert.equal((await probe()).status, 401);
});

test("the shop requires a live bearer credential and exposes no fixture endpoints", async () => {
  const shop = await startShop();
  try {
    assert.equal(new URL(shop.origin).hostname, "127.0.0.1");
    assert.equal((await fetch(shop.origin)).status, 401);
    await shop.withSession("correct", async ({ startUrl, token }) => {
      const headers = { Authorization: `Bearer ${token}` };
      for (const path of ["/seed", "/reset", "/orders/1/cancel"]) {
        const response = await fetch(new URL(path, startUrl), { headers });
        assert.equal(response.status, 404);
      }
      for (const path of ["/seed", "/reset", "/orders/3/cancel"]) {
        const response = await fetch(new URL(path, startUrl), {
          headers,
          method: "POST",
        });
        assert.equal(response.status, 404);
      }
    });
  } finally {
    await shop.close();
  }
  await assert.rejects(fetch(shop.origin));
  await assert.rejects(
    shop.withSession("correct", async () => assert.fail("Shop already closed")),
    /Shop is closed/,
  );
});
