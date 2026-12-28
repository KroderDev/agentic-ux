import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { compareVisual } from "../src/visual.ts";

async function scenario(t: TestContext) {
  const dir = await mkdtemp(".visual-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "private.json");
  const target = { role: "button", name: "Save" };
  await writeFile(
    path,
    JSON.stringify({
      version: 2,
      path: "/",
      before: target,
      steps: [{ action: "activate", target }],
      after: { role: "heading", name: "Private result" },
    }),
  );
  return path;
}

async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await server[Symbol.asyncDispose]();
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

const run = (...args: string[]) =>
  promisify(execFile)(process.execPath, ["src/visual.ts", ...args]);

test("both distinct grants and the scenario are required before any request", async (t) => {
  const file = await scenario(t);
  let requests = 0;
  const handler: RequestListener = (_, res) => {
    requests++;
    res.end();
  };
  const a = await serve(t, handler);
  const b = await serve(t, handler);
  for (const args of [
    [a, b + "/", file],
    [a + "/", b, file],
    [a, a, file],
    [a, b, file + "missing"],
    [a, b, file, "extra"],
  ]) {
    await assert.rejects(run(...args), {
      code: 2,
      stdout: "",
      stderr: "Invalid visual input\n",
    });
  }
  assert.equal(requests, 0);
});

function page(color = "blue", action = "result.hidden=false") {
  return `<button onclick="${action}">Save</button><h1 id="result" aria-label="Private result" hidden></h1>
  <style>
  body:has(h1:not([hidden])) button{display:none}
  h1{margin:0;width:16px;height:16px;background:blue}
  @media(width:390px) and (height:720px) and (resolution:1dppx){h1::after{content:'';display:block;width:5px;height:7px;background:${color}}}
  </style>
  <script>console.log('private'); HTMLCanvasElement.prototype.getContext=()=>null;
  if(localStorage.visited) document.body.remove(); else localStorage.visited='yes'</script>`;
}

function view(
  width: number,
  status: string,
  changed_pixels: number | null = null,
) {
  return { width, height: 720, status, changed_pixels };
}

test("counts changed final pixels at the affected viewport using one scenario snapshot", async (t) => {
  const file = await scenario(t);
  let reads = 0;
  const a = await serve(t, async (_, res) => {
    if (++reads === 1) await rm(file);
    res.writeHead(200, { "content-type": "text/html" }).end(page());
  });
  const b = await serve(t, (_, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(page("black")),
  );
  const result = {
    version: 1,
    views: [view(390, "changed", 35), view(1280, "identical", 0)],
  };
  await assert.rejects(run(a, b, file), {
    code: 1,
    stderr: "",
    stdout: JSON.stringify(result) + "\n",
  });
  assert.equal(reads, 4);
});

test("concurrent comparisons isolate changes at opposite viewport widths", async (t) => {
  const file = await scenario(t);
  const revision = (html: string) =>
    serve(t, (_, res) =>
      res.writeHead(200, { "content-type": "text/html" }).end(html),
    );
  const baseline = await revision(page());
  const narrow = await revision(page("black"));
  const wide = await revision(
    page("black").replace("390px", "1280px").replace("5px", "8px"),
  );
  const [first, second] = await Promise.all([
    compareVisual(baseline, narrow, file),
    compareVisual(baseline, wide, file),
  ]);
  assert.deepEqual(first.views, [
    view(390, "changed", 35),
    view(1280, "identical", 0),
  ]);
  assert.deepEqual(second.views, [
    view(390, "identical", 0),
    view(1280, "changed", 56),
  ]);
});

test("one unstable pixel within either revision invalidates that count", async (t) => {
  function changing(width: number) {
    let reads = 0;
    return serve(t, (_, res) => {
      const style =
        ++reads % 2
          ? ""
          : `<style>@media(width:${width}px){h1::before{content:'';position:absolute;top:0;left:0;width:1px;height:1px;background:#fefefe}}</style>`;
      res.writeHead(200, { "content-type": "text/html" }).end(page() + style);
    });
  }
  assert.deepEqual(
    await compareVisual(
      await changing(390),
      await changing(1280),
      await scenario(t),
    ),
    {
      version: 1,
      views: [view(390, "unstable"), view(1280, "unstable")],
    },
  );
});

test("an interrupted click overrides a change even when the final heading appears", async (t) => {
  const a = await serve(t, (_, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(page()),
  );
  const b = await serve(t, (_, res) =>
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        page("black").replace(
          "<button",
          `<button onmousedown="if(innerWidth===1280){result.hidden=false;this.remove()}"`,
        ),
      ),
  );
  const result = {
    version: 1,
    views: [view(390, "changed", 35), view(1280, "unavailable")],
  };
  await assert.rejects(run(a, b, await scenario(t)), {
    code: 3,
    stderr: "",
    stdout: JSON.stringify(result) + "\n",
  });
});

test("matching pages need no artifacts or page strings in the command report", async (t) => {
  const handler: RequestListener = (_, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(page());
  const result = {
    version: 1,
    views: [view(390, "identical", 0), view(1280, "identical", 0)],
  };
  assert.deepEqual(
    await run(
      await serve(t, handler),
      await serve(t, handler),
      await scenario(t),
    ),
    { stdout: JSON.stringify(result) + "\n", stderr: "" },
  );
});

test("failed observations, held reads and blocked routes cannot supply pixels", async (t) => {
  let holds = 0;
  let closed = 0;
  let forbidden = 0;
  const a = await serve(t, (req, res) => {
    if (req.url === "/hold") {
      holds++;
      res.on("close", () => closed++);
      return;
    }
    if (req.url !== "/") forbidden++;
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        page(
          "white",
          `result.hidden=false;fetch(innerWidth===390?'/hold':'/blocked?private')`,
        ),
      );
  });
  const b = await serve(t, (_, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(page()),
  );
  const unavailable = {
    version: 1,
    views: [view(390, "unavailable"), view(1280, "unavailable")],
  };
  assert.deepEqual(await compareVisual(a, b, await scenario(t)), unavailable);
  assert.equal(forbidden, 0);
  assert.equal(holds, 2);
  assert.equal(closed, holds);
  const failure = await serve(t, (_, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(page("white", "")),
  );
  assert.deepEqual(
    await compareVisual(b, failure, await scenario(t)),
    unavailable,
  );
});
