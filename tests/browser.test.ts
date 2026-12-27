import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createBrowserAdapter, type BrowserUI } from "../src/browser.ts";

async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

async function setup(t: TestContext, origin: string, concurrency?: number) {
  const root = await mkdtemp(join(tmpdir(), "browser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = createBrowserAdapter({ origin, artifactRoot: root, concurrency });
  return { root, run };
}

test("rejects unsafe settings and concurrent credential reuse", async (t) => {
  const origin = await serve(t, (_, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end("Ready");
  });
  const { run, root } = await setup(t, origin);
  assert.throws(
    () => createBrowserAdapter({ origin: "file:///", artifactRoot: root }),
    /Unauthorized/,
  );
  assert.throws(
    () => createBrowserAdapter({ origin, artifactRoot: root, concurrency: 0 }),
    /concurrency/,
  );
  const options = { startUrl: origin, token: randomUUID() };
  await assert.rejects(
    run({ ...options, timeoutMs: 0 }, async () => {}),
    /timeout/,
  );
  await assert.rejects(
    run({ ...options, token: "" }, async () => {}),
    /credential/,
  );
  await run(options, async () => {
    await assert.rejects(
      run(options, async () => {}),
      /credential/,
    );
  });
});

test("the coordinator can reuse capacity after every exit", async (t) => {
  const origin = await serve(t, (_, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end("Ready");
  });
  const { run } = await setup(t, origin, 1);
  const options = { startUrl: origin, token: randomUUID() };
  let old: BrowserUI;
  await run(options, async ({ ui }) => {
    old = ui;
    await assert.rejects(
      run(options, async () => {}),
      /capacity/,
    );
    await assert.rejects(
      ui.click("button", ""),
      /^Error: Browser action failed$/,
    );
  });
  await assert.rejects(old!.read(), /Browser action failed/);
  await assert.rejects(
    run(options, async ({ ui }) => {
      old = ui;
      throw new Error("coordinator failed");
    }),
    /coordinator failed/,
  );
  await assert.rejects(old!.read(), /Browser action failed/);
  const controller = new AbortController();
  await assert.rejects(
    run({ ...options, signal: controller.signal }, async ({ ui }) => {
      old = ui;
      controller.abort();
      return new Promise(() => {});
    }),
    /cancelled/,
  );
  await assert.rejects(old!.read(), /Browser action failed/);
  await assert.rejects(
    run({ ...options, signal: controller.signal }, async () => {}),
    /cancelled/,
  );
  let started = false;
  await assert.rejects(
    run({ ...options, timeoutMs: 3000 }, async ({ ui }) => {
      started = true;
      old = ui;
      await ui.click("link", "Missing");
    }),
    /timed out/,
  );
  assert(started);
  await assert.rejects(old!.read(), /Browser action failed/);
  assert.equal(await run(options, ({ ui }) => ui.read()), "Ready");
});

test("only the authorized origin receives traffic, even through popups and redirects", async (t) => {
  let hits = 0;
  const other = await serve(t, (_, res) => {
    hits++;
    res.end("outside");
  });
  let redirects = 0;
  const origin = await serve(t, (req, res) => {
    if (req.url === "/redirect") {
      redirects++;
      res.writeHead(302, { location: other }).end();
      return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end(`<a href="${other}" target="_blank">Popup</a>
      <a href="${other}">Leave</a><a href="/redirect">Bounce</a>
      <img src="${other}/pixel">`);
  });
  const { run } = await setup(t, origin);
  const token = randomUUID();
  for (const name of ["Popup", "Leave", "Bounce"]) {
    await run({ startUrl: origin, token }, async ({ ui }) => {
      await ui.click("link", name).catch(() => {});
      if (name === "Popup") await ui.reload();
    });
  }
  assert.equal(redirects, 1);
  assert.equal(hits, 0);
  for (const startUrl of [
    other,
    origin.replace("http:", "https:"),
    origin.replace("127.0.0.1", "localhost"),
    "data:text/html,test",
    `blob:${origin}/id`,
    `${origin}@localhost`,
  ]) {
    await assert.rejects(
      run({ startUrl, token }, async () => {}),
      /Unauthorized/,
    );
  }
  await assert.rejects(
    run({ startUrl: `${origin}/redirect`, token }, async () => {}),
    /^Error: Browser action failed$/,
  );
  assert.equal(hits, 0);
});

test("reloading after submit uses the new document's history entry", async (t) => {
  const origin = await serve(t, (req, res) => {
    if (req.url === "/receipt.js") {
      res.setHeader("Content-Type", "text/javascript");
      setTimeout(() => res.end('history.pushState(null, "", "/orders")'), 150);
      return;
    }
    res.setHeader("Content-Type", "text/html");
    if (req.method === "POST") {
      res.end('<script src="/receipt.js"></script>Submitted');
      return;
    }
    res.end(
      req.url === "/orders"
        ? "Updated orders"
        : '<form method="post"><button>Submit</button></form>',
    );
  });
  const { run } = await setup(t, origin);
  await run({ startUrl: origin, token: randomUUID() }, async ({ ui }) => {
    await ui.click("button", "Submit");
    await ui.reload();
    assert.equal(await ui.read(), "Updated orders");
  });
});

test("concurrent shoppers see only their account and changes", async (t) => {
  const tokens = [randomUUID(), randomUUID()];
  const origin = await serve(t, (req, res) => {
    const account = tokens.findIndex(
      (token) => req.headers.authorization === `Bearer ${token}`,
    );
    res.setHeader("Content-Type", "text/html");
    res.end(`<main>Account ${account} UX-1042</main>
      <span hidden>private</span>
      <button onclick="localStorage.status='Cancelled';document.cookie='changed=yes'">Cancel</button>
      <script>document.querySelector('main').append(localStorage.status || 'Open',document.cookie)</script>`);
  });
  const { root, run } = await setup(t, origin);
  const changed = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const paths = await Promise.all(
    tokens.map((token, i) =>
      run({ startUrl: origin, token }, async ({ ui, artifactDir }) => {
        assert.deepEqual(Object.keys(ui).sort(), ["click", "read", "reload"]);
        assert.equal(await ui.read(), `Account ${i} UX-1042Open\nCancel`);
        if (i === 0) {
          await ready.promise;
          await assert.rejects(
            run({ startUrl: origin, token: randomUUID() }, async () => {}),
            /capacity/,
          );
          await ui.click("button", "Cancel");
          changed.resolve();
        } else {
          ready.resolve();
          await changed.promise;
        }
        await ui.reload();
        assert.equal(
          await ui.read(),
          i === 0
            ? "Account 0 UX-1042Cancelledchanged=yes\nCancel"
            : "Account 1 UX-1042Open\nCancel",
        );
        return artifactDir;
      }),
    ),
  );
  assert.notEqual(paths[0], paths[1]);
  for (const path of paths) {
    assert(path.startsWith(root + "/"));
    assert.deepEqual(await readdir(path), []);
  }
});
