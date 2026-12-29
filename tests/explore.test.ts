import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { exploreApp } from "../src/explore.ts";

const save = { role: "button", name: "Save Paper Moon" };
const open = { role: "link", name: "Open shelf", path: "/shelf" };
const show = { role: "button", name: "Show books" };
const config = {
  version: 1,
  path: "/",
  before: { role: "heading", name: "Reading desk" },
  goal: { role: "heading", name: "Paper Moon saved" },
  preserve: { role: "status", name: "Sand Atlas unchanged" },
  choices: [save, open, show],
  max_steps: 4,
  require_reload: true,
};
const desk = `<h1>Reading desk</h1>`;
const invariant = `<div role="status" aria-label="Sand Atlas unchanged">OK</div>`;
const link = `<a href="/shelf">Open shelf</a>`;
const saved = `<h1>Paper Moon saved</h1>`;
const button = `<button onclick="if(event.isTrusted){localStorage.saved=1;document.querySelector('h1').textContent='Paper Moon saved'}">Save Paper Moon</button>`;
const shelf = `${desk}${button}<script>if(localStorage.saved)document.querySelector('h1').textContent='Paper Moon saved'</script>`;

async function fixture(t: TestContext, html: (path: string) => string) {
  const dir = await mkdtemp(".explore-");
  const file = join(dir, "private.json");
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url!);
    if (req.url === "/slow.js") {
      setTimeout(
        () => res.writeHead(200, { "content-type": "text/javascript" }).end(),
        300,
      );
      return;
    }
    res.writeHead(200, { "content-type": "text/html" }).end(html(req.url!));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    await rm(dir, { recursive: true, force: true });
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  await writeFile(file, JSON.stringify(config));
  return { origin, file, requests };
}

function result(
  completed_steps: number,
  reloaded = false,
  outcome = "unverified",
) {
  return { version: 1, outcome, evidence: { completed_steps, reloaded } };
}

test("observes a changed independent status after any activation or reload but needs evidence", async (t) => {
  const changed = invariant.replace("unchanged", "saved");
  const content = invariant + desk + link;
  const { origin, file, requests } = await fixture(t, (path) =>
    path === "/shelf" ? changed + shelf : content,
  );
  assert.deepEqual(await exploreApp(origin, file), result(1, false, "failure"));
  assert.deepEqual(requests, ["/", "/shelf"]);
  for (const [reload, outcome] of [
    [changed + saved, "failure"],
    [saved, "unverified"],
    [invariant + "<p>Unknown</p>", "unverified"],
    [invariant + button, "failure"],
    [invariant + saved + saved, "unverified"],
  ] as const) {
    let first = true;
    const app = await fixture(t, () => {
      if (!first) return reload;
      first = false;
      return invariant + shelf;
    });
    assert.deepEqual(
      await exploreApp(app.origin, app.file),
      result(1, true, outcome),
    );
  }
});

test("rejects expanded authority, duplicate identities and fields before any request", async (t) => {
  const { origin, file, requests } = await fixture(t, () => desk);
  await assert.rejects(exploreApp(origin + "/", file), /Invalid app input/);
  for (const change of [
    { choices: [save, { ...save, name: "Save  Paper Moon" }] },
    { choices: [open, { ...open, path: "/other" }] },
    { choices: [{ ...save, path: "/" }] },
    { choices: [{ ...open, path: "/../other" }] },
    { choices: [config.before] },
    { choices: [] },
    { choices: Array(9).fill(save) },
    { goal: { ...config.goal, selector: "*" } },
    { script: "private" },
    { version: 2 },
    { require_reload: false },
    { max_steps: 9 },
    { max_steps: 0 },
    { max_steps: 1.5 },
  ]) {
    await writeFile(file, JSON.stringify({ ...config, ...change }));
    await assert.rejects(exploreApp(origin, file), /Invalid app input/);
  }
  await writeFile(file, JSON.stringify(config).replace("{", '{"version":1,'));
  await assert.rejects(exploreApp(origin, file), /Invalid app input/);
  assert.deepEqual(requests, []);
});

test("checkout command emits only bounded evidence and distinct exit codes", async (t) => {
  let content = shelf;
  const { origin, file } = await fixture(t, () => invariant + content);
  async function command(code: number, expected?: object) {
    const output = await new Promise<object>((resolve) =>
      execFile(
        process.execPath,
        ["src/explore.ts", origin, file],
        (error, stdout, stderr) =>
          resolve({ code: error?.code ?? 0, stdout, stderr }),
      ),
    );
    assert.deepEqual(output, {
      code,
      stdout: expected ? JSON.stringify(expected) + "\n" : "",
      stderr: expected ? "" : "Invalid app input\n",
    });
  }
  await command(0, result(1, true, "pass"));
  content = desk + button;
  await command(1, result(1, true, "failure"));
  content = desk + saved + button;
  await command(3, result(0));
  await writeFile(file, "{}");
  await command(2);
});

test("concurrent runs adapt to different visible choices and reload in isolated storage", async (t) => {
  const branch = `<button onclick="this.hidden=true;this.nextElementSibling.hidden=false">Show books</button><a hidden href="/shelf">Open shelf</a>`;
  const { origin, file, requests } = await fixture(
    t,
    (path) =>
      invariant +
      (path === "/shelf" ? shelf : desk + (path === "/" ? link : branch)),
  );
  const other = file + ".other";
  await writeFile(
    other,
    JSON.stringify({ ...config, path: "/other", choices: [open, show, save] }),
  );
  assert.deepEqual(
    await Promise.all([exploreApp(origin, file), exploreApp(origin, other)]),
    [result(2, true, "pass"), result(3, true, "pass")],
  );
  assert.deepEqual(requests.sort(), [
    "/",
    "/other",
    "/shelf",
    "/shelf",
    "/shelf",
    "/shelf",
  ]);
});

test("requires visible choices and non-inert observations across shadow boundaries", async (t) => {
  for (const content of [
    `<div inert><template shadowrootmode="open">${invariant}</template></div>` +
      shelf,
    invariant + shelf.replace(desk, `<section inert>${desk}</section>`),
    invariant + shelf.replace("<button", `<button style="opacity:0"`),
  ]) {
    const { origin, file } = await fixture(t, () => content);
    assert.deepEqual(await exploreApp(origin, file), result(0));
  }
  const { origin, file } = await fixture(
    t,
    () =>
      invariant +
      shelf.replace(
        "localStorage.saved=1",
        `localStorage.saved=1;document.querySelector('h1').inert=true`,
      ),
  );
  assert.deepEqual(await exploreApp(origin, file), result(1));
});

for (const role of [
  "button",
  "switch checkbox",
  "button ",
  "menuitemcheckbox ",
  "menuitemradio menuitemcheckbox",
  "slider",
]) {
  test(`blocks a nested span with role="${role}" before activation`, async (t) => {
    const other = button
      .replace("<button", `<span role="${role}"`)
      .replace(`${save.name}</button>`, "Other</span>");
    const control = `<div style="width:fit-content" role="button" aria-label="Save">${other}</div>`;
    const { origin, file, requests } = await fixture(
      t,
      () => invariant + shelf.replace(button, control),
    );
    await writeFile(
      file,
      JSON.stringify({ ...config, choices: [{ ...save, name: "Save" }] }),
    );
    assert.deepEqual(await exploreApp(origin, file), result(0));
    assert.deepEqual(requests, ["/"]);
  });
}

test("refuses a nested control hidden by a closed shadow root", async (t) => {
  const slider = button
    .replace("<button", `<span role="slider"`)
    .replace(`${save.name}</button>`, "Other</span>");
  const control = `<div style="width:fit-content" role="button" aria-label="${save.name}"><template shadowrootmode="closed">${slider}</template></div>`;
  const { origin, file, requests } = await fixture(
    t,
    () => invariant + shelf.replace(button, control),
  );
  assert.deepEqual(await exploreApp(origin, file), result(0));
  assert.deepEqual(requests, ["/"]);
});

test("refuses a nested control present only while pressing the pointer", async (t) => {
  const control = button
    .replace(
      save.name,
      `<span onpointermove="this.role='slider'" onmouseup="this.role='img'">Other</span>`,
    )
    .replace("<button", `<button aria-label="${save.name}"`);
  const { origin, file, requests } = await fixture(
    t,
    () => invariant + shelf.replace(button, control),
  );
  assert.deepEqual(await exploreApp(origin, file), result(0));
  assert.deepEqual(requests, ["/"]);
});

test("only ordinary children can receive a choice's click", async (t) => {
  const other = button
    .replace(save.name, "Other")
    .replace("onclick", `onmousedown="fetch('/down')" onclick`);
  for (const [control, expected] of [
    [
      `<div style="width:fit-content" role="button" aria-label="Save Paper Moon">${other}</div>`,
      result(0),
    ],
    [
      button.replace(
        save.name,
        `<span onmouseup="this.role='button'">Save Paper Moon</span>`,
      ),
      result(0),
    ],
    [
      button.replace(save.name, `<span>Save Paper Moon</span>`),
      result(1, true, "pass"),
    ],
    [
      button.replace(
        save.name,
        `<span role="presentation">Save Paper Moon</span>`,
      ),
      result(1, true, "pass"),
    ],
    [
      button.replace(
        save.name,
        `<span role="img" aria-label="Save Paper Moon">★</span>`,
      ),
      result(1, true, "pass"),
    ],
  ] as const) {
    const { origin, file, requests } = await fixture(
      t,
      () => invariant + shelf.replace(button, control),
    );
    assert.deepEqual(await exploreApp(origin, file), expected);
    assert.ok(!requests.includes("/down"));
  }
});

test("waits for a selected destination to load before choosing again", async (t) => {
  const { origin, file } = await fixture(
    t,
    (path) =>
      invariant +
      (path === "/" ? desk + link : `<script src="/slow.js"></script>` + shelf),
  );
  assert.deepEqual(await exploreApp(origin, file), result(2, true, "pass"));
});

test("only requested transitions can load a document, including at startup", async (t) => {
  for (const html of [
    `<script>location.replace('/private')</script>`,
    `<a href="/private">Open shelf</a>`,
    `<a href="/shelf" onmousedown="this.href='/other'" onclick="location='/shelf';return false">Open shelf</a>`,
    `<a href="/shelf" onclick="location='/private';return false">Open shelf</a>`,
    `<button onclick="location='/private'">Save Paper Moon</button>`,
    `<img src="/private?secret">`,
  ]) {
    const { origin, file, requests } = await fixture(
      t,
      (path) => desk + invariant + (path === "/" ? html : saved),
    );
    assert.equal((await exploreApp(origin, file)).outcome, "unverified");
    assert.deepEqual(requests, ["/"]);
  }
});

test("stops on stale choices, interrupted delivery, hidden or ambiguous controls and missing prerequisites", async (t) => {
  for (const content of [
    invariant +
      shelf.replace(
        "onclick",
        `onmousedown="this.insertAdjacentHTML('afterend','<button>Show books</button>')" onclick`,
      ),
    invariant + shelf.replace("onclick", `onmousedown="this.remove()" onclick`),
    invariant + shelf.replace("<button", "<button hidden"),
    invariant + shelf + link,
    invariant + shelf + button,
    invariant + shelf + invariant,
    shelf,
    invariant + button,
  ]) {
    const { origin, file, requests } = await fixture(t, () => content);
    assert.deepEqual(await exploreApp(origin, file), result(0));
    assert.deepEqual(requests, ["/"]);
  }
});

test("an exhausted budget, a repeated choice or a hidden goal cannot earn a pass", async (t) => {
  for (const [content, max_steps] of [
    [shelf, 1],
    [desk + `<button>Save Paper Moon</button>`, 8],
    [
      desk +
        `<button onclick="this.hidden=true">Save Paper Moon</button><h1 hidden>Paper Moon saved</h1>`,
      2,
    ],
  ] as const) {
    const { origin, file, requests } = await fixture(
      t,
      () => invariant + content,
    );
    await writeFile(
      file,
      JSON.stringify({ ...config, choices: [save], max_steps }),
    );
    assert.deepEqual(await exploreApp(origin, file), result(1));
    assert.deepEqual(requests, ["/"]);
  }
});
