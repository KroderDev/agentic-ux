import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, type TestContext } from "node:test";
import { checkApp } from "../src/app.ts";

const before = { role: "heading", name: "Reading list" };
const activate = { role: "button", name: "Save for later" };
const after = { role: "heading", name: "Saved for later" };
const config = { version: 1, path: "/", before, activate, after };

async function fixture(t: TestContext, value: object = config) {
  const dir = await mkdtemp(".app-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "private.json");
  await writeFile(file, JSON.stringify(value));
  return file;
}

async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

const pass = {
  version: 1,
  outcome: "pass",
  evidence: { before: true, activated: true, afterChecked: true, after: true },
};

test("honors UTF-8 accessible names in a separate document", async (t) => {
  const origin = await serve(t, (req, res) =>
    res
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(
        req.url === "/"
          ? `<h1>Reading list</h1><a href="/saved">Save for later</a>`
          : "<h1>Saved: 📚</h1>",
      ),
  );
  const file = await fixture(t, {
    ...config,
    activate: { ...activate, role: "link" },
    after: { ...after, name: "Saved: 📚" },
  });
  assert.deepEqual(await checkApp(origin, file), pass);
});

test("command requires a separate grant and prints a scrubbed observation", async (t) => {
  const run = (...args: string[]) =>
    promisify(execFile)(process.execPath, ["src/app.ts", ...args]);
  const file = await fixture(t, {
    ...config,
    activate: undefined,
    after: before,
  });
  await assert.rejects(run(file), {
    code: 2,
    stderr: "Invalid app input\n",
    stdout: "",
  });
  const origin = await serve(t, (_, res) =>
    res
      .writeHead(200, { "content-type": "text/html" })
      .end("<h1>Reading list</h1>private"),
  );
  const { stdout, stderr } = await run(origin, file);
  assert.equal(stderr, "");
  assert.deepEqual(JSON.parse(stdout), {
    ...pass,
    evidence: { ...pass.evidence, activated: false },
  });
});

test("only forwards safe app reads; never follows redirects or contacts another grant", async (t) => {
  const seen: string[] = [];
  const other = await serve(t, (_, res) => {
    seen.push("other");
    res.end();
  });
  const origin = await serve(t, (req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.url === "/redirect")
      return res.writeHead(302, { location: "/private" }).end();
    if (req.url === "/download")
      return res
        .writeHead(200, {
          "content-type": "text/html",
          "content-disposition": "attachment",
        })
        .end("<h1>Reading list</h1>");
    const html: Record<string, string> = {
      "/foreign": `<a href="${other}/private">Save for later</a>`,
      "/post": `<script>fetch('/private',{method:'POST'})</script>`,
      "/restricted": `<iframe src="/private"></iframe><script>
      window.open('/private'); navigator.serviceWorker.register('/private').catch(()=>{});
      new WebSocket('ws://' + location.host + '/private');</script>`,
      "/slow": `<script>fetch('/private')</script>`,
    };
    if (req.url === "/private") return;
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(`<h1>Reading list</h1>${html[req.url!]}`);
  });
  for (const path of [
    "/foreign",
    "/redirect",
    "/download",
    "/post",
    "/restricted",
    "/slow",
  ]) {
    const file = await fixture(t, {
      ...config,
      path,
      activate: path === "/foreign" ? { ...activate, role: "link" } : undefined,
      after: before,
    });
    const result = await checkApp(origin, file);
    assert.equal(
      result.outcome,
      path === "/restricted" ? "pass" : "unverified",
      path,
    );
  }
  assert.deepEqual(seen, [
    "GET /foreign",
    "GET /redirect",
    "GET /download",
    "GET /post",
    "GET /restricted",
    "GET /slow",
    "GET /private",
  ]);
});

test(
  "times out a stalled document and closes the connection",
  { timeout: 12000 },
  async (t) => {
    const closed = Promise.withResolvers<void>();
    const origin = await serve(t, (_, res) =>
      res.on("close", () => closed.resolve()),
    );
    const result = await checkApp(origin, await fixture(t));
    assert.deepEqual(result, {
      version: 1,
      outcome: "unverified",
      evidence: {
        before: false,
        activated: false,
        afterChecked: false,
        after: false,
      },
    });
    await closed.promise;
  },
);

test("only an observed unmet postcondition fails", async (t) => {
  const origin = await serve(t, (_, res) =>
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<h1>Reading list</h1><a href="#saved">Save for later</a><h2 hidden>Saved for later</h2><h2>Saved for later!</h2><button>Saved for later</button>`,
      ),
  );
  const file = await fixture(t, {
    ...config,
    activate: { ...activate, role: "link" },
  });
  assert.deepEqual(await checkApp(origin, file), {
    version: 1,
    outcome: "failure",
    evidence: {
      before: true,
      activated: true,
      afterChecked: true,
      after: false,
    },
  });
  assert.deepEqual(await checkApp(origin, await fixture(t)), {
    version: 1,
    outcome: "unverified",
    evidence: {
      before: true,
      activated: false,
      afterChecked: false,
      after: false,
    },
  });
  assert.equal(
    (await checkApp(origin, await fixture(t, { ...config, before: after })))
      .outcome,
    "unverified",
  );
});

test("requires an actual click on the requested control even when the heading changes", async (t) => {
  const origin = await serve(t, (req, res) => {
    const change =
      req.url === "/early"
        ? "document.querySelector('h1').textContent='Saved for later';"
        : "";
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<h1>Reading list</h1><button onmousedown="${change}this.remove()">Save for later</button>`,
      );
  });
  for (const path of ["/early", "/removed"]) {
    const file = await fixture(t, { ...config, path });
    assert.deepEqual(await checkApp(origin, file), {
      version: 1,
      outcome: "unverified",
      evidence: {
        before: true,
        activated: false,
        afterChecked: false,
        after: false,
      },
    });
  }
});

test("overlapping sessions independently activate by accessible name and emit only flags", async (t) => {
  const requests: string[] = [];
  const origin = await serve(t, (req, res) => {
    requests.push(
      `${req.method} ${req.url} ${req.headers.cookie} ${req.headers.authorization}`,
    );
    if (req.url === "/app.js") {
      res.writeHead(200, { "content-type": "text/javascript" })
        .end(`if (!localStorage.used && innerWidth === 1280 && innerHeight === 720) {
        localStorage.used = '1'; document.cookie='private=1';
        document.querySelector('button').onclick = () => document.querySelector('h1').textContent = 'Saved for later';
      }`);
    } else
      res
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(
          `<h1>Reading list</h1><button aria-label="Save for later">private</button><script src="/app.js"></script>`,
        );
  });
  const file = await fixture(t, { ...config, path: "/books/" });
  assert.deepEqual(
    await Promise.all([checkApp(origin, file), checkApp(origin, file)]),
    [pass, pass],
  );
  assert.deepEqual(requests.sort(), [
    "GET /app.js undefined undefined",
    "GET /app.js undefined undefined",
    "GET /books/ undefined undefined",
    "GET /books/ undefined undefined",
  ]);
});

test("rejects noncanonical grants and invalid files without disclosing input", async (t) => {
  const file = await fixture(t);
  const origin = "http://127.0.0.1:3000";
  const invalid = { message: "Invalid app input" };
  for (const grant of [
    "",
    origin + "/",
    origin + "#private",
    "https://127.0.0.1:3000",
    "http://private@127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.1:3000",
    ...["03000", "1023", "65536"].map((port) => `http://127.0.0.1:${port}`),
  ]) {
    await assert.rejects(checkApp(grant, file), invalid);
  }
  await symlink("private.json", file + ".link");
  for (const path of [".", file + ".link", file + ".missing"]) {
    await assert.rejects(checkApp(origin, path), invalid);
  }
  const json = JSON.stringify(config);
  for (const data of [
    "{private",
    "null",
    json + " ".repeat(4096),
    Buffer.from(json.replace("Reading", "\xff"), "latin1"),
    json.replace("{", '{"path":"/other",'),
    ...[
      { version: 2 },
      { origin },
      { activate: before },
      { before: null },
      { after: { ...after, selector: "private" } },
      { before: { ...before, name: " " } },
      { activate: { ...activate, name: "\u200b" } },
      { after: { ...after, name: "\u00ad \u200b" } },
      { after: { ...after, role: "script" } },
      ...[
        "//private",
        origin,
        "/../x",
        "/%2e",
        "/a\\b",
        "/?private",
        "/#private",
      ].map((path) => ({ path })),
    ].map((change) => JSON.stringify({ ...config, ...change })),
  ]) {
    await writeFile(file, data);
    await assert.rejects(checkApp(origin, file), invalid);
  }
});
