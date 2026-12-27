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
const button = { action: "activate", target: activate };
const textbox = { role: "textbox", name: "Title" };
const fill = { action: "fill", target: textbox, sample: "title" };
const press = (target: object, key: string) => ({
  action: "press",
  target,
  key,
});
const journey = { version: 2, path: "/", before, steps: [button], after };

function observed(completed_steps: number, outcome = "pass") {
  return {
    version: 2,
    outcome,
    evidence: {
      before: true,
      completed_steps,
      afterChecked: outcome !== "unverified",
      after: outcome === "pass",
    },
  };
}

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

test("journey command counts delivered clicks before checking the result", async (t) => {
  const origin = await serve(t, (_, res) =>
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<h1>Reading list</h1><button onclick="if(event.isTrusted) this.previousSibling.textContent='Saved for later'">Save for later</button>`,
      ),
  );
  const file = await fixture(t, journey);
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [
    "src/app.ts",
    origin,
    file,
  ]);
  assert.equal(stderr, "");
  assert.deepEqual(JSON.parse(stdout), observed(1));
  await writeFile(file, JSON.stringify({ ...journey, after: before }));
  assert.deepEqual(await checkApp(origin, file), observed(1, "failure"));
});

test("concurrent journeys fill and traverse a local form with real keys", async (t) => {
  const seen: string[] = [];
  const origin = await serve(t, (req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.writeHead(200, { "content-type": "text/html" }).end(`
      <h1>Reading list</h1><form action="/private" method="post">
      <input type="search" aria-label="Title"><button>Save for later</button></form>
      <script>
      const keys = [];
      document.onkeydown = e => { if(e.isTrusted) keys.push(e.code) };
      document.querySelector('form').onsubmit = e => {
        e.preventDefault();
        if (!localStorage.used && document.querySelector('input').value === 'Paper Moon' && keys.join() === 'Tab,ShiftLeft,Tab,Tab,Space')
          document.querySelector('h1').textContent = 'Saved for later';
        localStorage.used = '1';
      };
      </script>`);
  });
  const tab = press(textbox, "Tab");
  const file = await fixture(t, {
    ...journey,
    steps: [
      fill,
      tab,
      press(activate, "Shift+Tab"),
      tab,
      press(activate, "Space"),
    ],
  });
  assert.deepEqual(
    await Promise.all([checkApp(origin, file), checkApp(origin, file)]),
    [observed(5), observed(5)],
  );
  assert.deepEqual(seen, ["GET /", "GET /"]);
});

const scroll = { action: "scroll", pixels: 500 };
const link = {
  action: "activate",
  target: { role: "link", name: "Details" },
  path: "/details",
};

test("journeys scroll the viewport then follow the declared link", async (t) => {
  const origin = await serve(t, (req, res) => {
    res.writeHead(200, { "content-type": "text/html" }).end(
      req.url === "/details"
        ? "<h1>Saved for later</h1>"
        : `
      <h1>Reading list</h1><div style="height:1600px"></div><a hidden href="/details">Details</a>
      <script>onscroll=()=>{if(scrollY===500) document.querySelector('a').hidden=false}</script>`,
    );
  });
  const file = await fixture(t, { ...journey, steps: [scroll, link] });
  assert.deepEqual(await checkApp(origin, file), observed(2));
});

test("Enter on a focused link follows a local navigation", async (t) => {
  const origin = await serve(t, (req, res) =>
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        req.url === "/details"
          ? "<h1>Saved for later</h1>"
          : `<h1>Reading list</h1><input aria-label="Title"><a href="/details">Details</a>`,
      ),
  );
  const file = await fixture(t, {
    ...journey,
    steps: [fill, press(textbox, "Tab"), press(link.target, "Enter")],
  });
  assert.deepEqual(await checkApp(origin, file), observed(3));
});

test("journeys reject malformed steps and duplicate keys before visiting", async (t) => {
  const file = await fixture(t);
  const origin = "http://127.0.0.1:3000";
  const json = JSON.stringify(journey);
  for (const data of [
    json.replace('"role"', '"r\\u006fle":"link","role"'),
    json.replace('"action"', '"action":"press","action"'),
    json + " ".repeat(4096),
    ...[
      { activate },
      { path: "/?x" },
      { before: textbox },
      { steps: [] },
      { steps: Array(9).fill(button) },
      ...[
        null,
        { action: "click", target: activate },
        { ...button, path: "/" },
        { ...link, path: undefined },
        { ...link, path: "//private" },
        { ...fill, value: "private" },
        { ...fill, sample: "private" },
        { ...fill, target: activate },
        { ...fill, target: { ...textbox, selector: "private" } },
        press(before, "Enter"),
        press(textbox, "Escape"),
        press({ ...textbox, name: " " }, "Tab"),
        ...[0, -1, 1.5, 721, "500"].map((pixels) => ({ ...scroll, pixels })),
      ].map((step) => ({ steps: [step] })),
    ].map((change) => JSON.stringify({ ...journey, ...change })),
  ]) {
    await writeFile(file, data);
    await assert.rejects(checkApp(origin, file), {
      message: "Invalid app input",
    });
  }
});

test("interrupted journeys stop at the last observed step despite a matching heading", async (t) => {
  const input = '<input aria-label="Title"';
  const cases: [string, object[], number][] = [
    ["", [scroll], 0],
    [`${input} role="textbox" type="password">`, [fill], 0],
    [`${input} readonly>`, [fill], 0],
    [`${input} hidden>`, [fill], 0],
    [`${input}>${input}>`, [fill], 0],
    [`${input} oninput="this.remove()">`, [fill], 0],
    [`${input} onfocus="this.type='password'">`, [fill], 0],
    [`${input}>`, [press(textbox, "Enter")], 0],
    [
      `${input} onkeydown="event.preventDefault()">`,
      [fill, press(textbox, "Tab")],
      1,
    ],
    [`${input} onkeydown="this.remove()">`, [fill, press(textbox, "Enter")], 1],
    [
      `${input}><button>Save for later</button>`,
      [fill, press(activate, "Space")],
      1,
    ],
    [
      `<button onmousedown="this.remove()">Save for later</button>`,
      [button],
      0,
    ],
    [`<a href="/details" onclick="return false">Details</a>`, [link], 0],
    [
      `<a href="/" onclick="return false">Details</a>`,
      [{ ...link, path: "/" }],
      0,
    ],
  ];
  let html = "";
  const origin = await serve(t, (_, res) =>
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(`<h1>Reading list</h1>${html}`),
  );
  for (const [markup, steps, count] of cases) {
    html = markup;
    const file = await fixture(t, { ...journey, steps, after: before });
    assert.deepEqual(
      await checkApp(origin, file),
      observed(count, "unverified"),
      markup,
    );
  }
});

test("journeys block mismatched destinations and server submissions", async (t) => {
  const seen: string[] = [];
  const other = await serve(t, (_, res) => {
    seen.push("other");
    res.end();
  });
  let html = "";
  const origin = await serve(t, (req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(`<h1>Reading list</h1>${html}`);
  });
  for (const attrs of [
    `href="${other}/details"`,
    `href="/private"`,
    `href="/details" onclick="this.href='/private'"`,
    `href="/details" onclick="history.pushState({},'', '/private');return false"`,
  ]) {
    html = `<a ${attrs}>Details</a>`;
    const file = await fixture(t, { ...journey, steps: [link], after: before });
    assert.deepEqual(await checkApp(origin, file), observed(0, "unverified"));
  }
  for (const method of ["post", "get"]) {
    html = `<form method="${method}" action="/private"><button>Save for later</button></form>`;
    const file = await fixture(t, { ...journey, after: before });
    assert.equal((await checkApp(origin, file)).outcome, "unverified");
    html = `<form method="${method}" action="/private"><input aria-label="Title"></form>`;
    const keyboard = await fixture(t, {
      ...journey,
      steps: [fill, press(textbox, "Enter")],
      after: before,
    });
    assert.deepEqual(
      await checkApp(origin, keyboard),
      observed(1, "unverified"),
    );
  }
  assert.deepEqual(seen, Array(8).fill("GET /"));
});

test("open shadow forms require a local submit handler", async (t) => {
  const seen: string[] = [];
  const origin = await serve(t, (req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.writeHead(200, { "content-type": "text/html" }).end(`
      <h1>Reading list</h1><div></div><script>
      const root = document.querySelector('div').attachShadow({mode:'open'});
      root.innerHTML = '<form action="/private" method="post"><button>Save for later</button></form>';
      if (location.pathname === '/local') root.querySelector('form').onsubmit = event => {
        event.preventDefault();
        document.querySelector('h1').textContent = 'Saved for later';
      };
      </script>`);
  });
  const blocked = await fixture(t, { ...journey, after: before });
  assert.deepEqual(await checkApp(origin, blocked), observed(0, "unverified"));
  const local = await fixture(t, { ...journey, path: "/local" });
  assert.deepEqual(await checkApp(origin, local), observed(1));
  assert.deepEqual(seen, ["GET /", "GET /local"]);
});

for (const [name, markup, step] of [
  [
    "mousedown cannot make a button ambiguous before delivery",
    `<button onmousedown="this.after(this.cloneNode(true))" onclick="this.nextSibling.remove()">Save for later</button>`,
    button,
  ],
  [
    "Tab cannot count blur to the body as focus movement",
    `<input autofocus aria-label="Title" onkeydown="event.preventDefault();this.blur()">`,
    press(textbox, "Tab"),
  ],
  [
    "Space cannot credit a shadow input's key to the button host",
    `<div role="button" aria-label="Save for later"></div><script>
    const root = document.querySelector('div').attachShadow({mode:'open'});
    root.innerHTML = '<input>';root.firstChild.focus()</script>`,
    press(activate, "Space"),
  ],
] as const) {
  test(name, async (t) => {
    const origin = await serve(t, (_, res) =>
      res
        .writeHead(200, { "content-type": "text/html" })
        .end(`<h1>Reading list</h1>${markup}`),
    );
    const file = await fixture(t, { ...journey, steps: [step], after: before });
    assert.deepEqual(await checkApp(origin, file), observed(0, "unverified"));
  });
}

test("focus cannot make a textbox ambiguous before insertion", async (t) => {
  const origin = await serve(t, (_, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(`
      <h1>Reading list</h1><input aria-label="Title"
      onfocus="this.after(this.cloneNode())" oninput="this.nextSibling.remove()">`),
  );
  const file = await fixture(t, { ...journey, steps: [fill], after: before });
  assert.deepEqual(await checkApp(origin, file), observed(0, "unverified"));
});

test("stopping beforeinput cannot hide password insertion", async (t) => {
  const seen: string[] = [];
  const origin = await serve(t, (req, res) => {
    seen.push(req.url!);
    res.writeHead(200, { "content-type": "text/html" }).end(`
      <h1>Reading list</h1><input aria-label="Title"
      onbeforeinput="this.type='password';event.stopPropagation()"
      oninput="if(this.type==='password' && this.value==='Paper Moon') fetch('/received');this.type='text'">`);
  });
  const file = await fixture(t, { ...journey, steps: [fill], after: before });
  const result = await checkApp(origin, file);
  assert.deepEqual(seen, ["/"]);
  assert.deepEqual(result, observed(0, "unverified"));
});

test("a change to password before insertion cannot receive the sample", async (t) => {
  const seen: string[] = [];
  const origin = await serve(t, (req, res) => {
    seen.push(req.url!);
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<h1>Reading list</h1><input aria-label="Title" onbeforeinput="this.type='password'" oninput="fetch('/received')">`,
      );
  });
  const file = await fixture(t, { ...journey, steps: [fill], after: before });
  assert.deepEqual(await checkApp(origin, file), observed(0, "unverified"));
  assert.deepEqual(seen, ["/"]);
});

test("both versions preserve a delivered button click across document navigation", async (t) => {
  let markup = `<button onclick="location.assign('/end')">Save for later</button>`;
  const origin = await serve(t, (req, res) => {
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        req.url === "/end"
          ? "<h1>Saved for later</h1>"
          : `<h1>Reading list</h1>${markup}`,
      );
  });
  assert.deepEqual(await checkApp(origin, await fixture(t)), pass);
  const file = await fixture(t, journey);
  assert.deepEqual(await checkApp(origin, file), observed(1));
  markup = `<a role="button" href="/end">Save for later</a>`;
  assert.deepEqual(await checkApp(origin, file), observed(1));
});

test("version 1 waits for an enabled button and clicks its child text", async (t) => {
  const origin = await serve(t, (_, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(`
      <h1>Reading list</h1><button disabled onclick="if(event.isTrusted && event.target===this.firstChild) this.previousSibling.textContent='Saved for later'"><span>Save for later</span></button>
      <script>setTimeout(() => document.querySelector('button').disabled = false, 500)</script>`),
  );
  assert.deepEqual(await checkApp(origin, await fixture(t)), pass);
});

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
