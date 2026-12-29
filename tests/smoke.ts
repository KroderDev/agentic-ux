import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import pkg from "../package.json" with { type: "json" };
import { writeSuite } from "./suite.ts";
import { cancellationSuite, smoke } from "./cancellation.ts";

const cwd = mkdtempSync(join(tmpdir(), "agentic-ux-"));
const pnpm = process.env.npm_execpath ?? "pnpm";

async function serve(server: Server) {
  server.on("request", (req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    if (req.url === "/desk" || req.url === "/saved") {
      const desk = req.url === "/desk";
      res.end(
        `<h1>Desk</h1><button>${desk ? "Original" : "Changed"}</button>${desk ? '<a href="/saved">Withheld</a>' : "<h2>Saved</h2>"}`,
      );
      return;
    }
    res.end(`<button onclick="this.textContent='Saved'">Withheld</button>`);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

try {
  execFileSync(pnpm, ["pack", "--pack-destination", cwd]);
  const archive = `agentic-ux-${pkg.version}.tgz`;
  const files = [
    "assertions",
    "experiment",
    "persona",
    "result",
    "scenario",
  ].map((kind) => `${kind}.schema.json`);
  const inventory = [
    "package.json",
    "README.md",
    ...[
      "app",
      "browser",
      "cancellation",
      "capacities",
      "cli",
      "contracts",
      "diagnose",
      "evaluation",
      "explore",
      "findings",
      "fixtures",
      "html",
      "llama",
      "matrix",
      "pilot",
      "report",
      "scripted",
      "shop",
      "suite",
      "tester",
      "visual",
    ].map((name) => `dist/${name}.js`),
    ...["SHA256SUMS", ...files].map((path) => `schemas/v1/${path}`),
  ].map((path) => `package/${path}`);
  const entries = execFileSync("tar", ["-tzf", archive], {
    cwd,
    encoding: "utf8",
  });
  assert.deepEqual(entries.trimEnd().split("\n").sort(), inventory.sort());
  const details = execFileSync("tar", ["-tvzf", archive], {
    cwd,
    encoding: "utf8",
  });
  assert.equal(details.match(/^-/gm)?.length, 29);
  execFileSync("tar", ["-xzf", archive], { cwd });
  const unpacked = join(cwd, "package");
  copyFileSync("pnpm-lock.yaml", join(unpacked, "pnpm-lock.yaml"));
  const store = dirname(
    execFileSync(pnpm, ["store", "path"], { encoding: "utf8" }).trim(),
  );
  execFileSync(
    pnpm,
    [
      "install",
      "--prod",
      "--offline",
      "--frozen-lockfile",
      "--ignore-scripts",
      "--store-dir",
      store,
    ],
    { cwd: unpacked, stdio: "inherit" },
  );
  execFileSync(
    pnpm,
    ["add", "--offline", "--ignore-scripts", "agentic-ux@link:./package"],
    { cwd, stdio: "inherit" },
  );
  const bin = join(cwd, "node_modules/.bin/agentic-ux");
  const options = { cwd, encoding: "utf8" } as const;
  assert.match(execFileSync(bin, ["--help"], options), /Usage: agentic-ux/);
  assert.equal(execFileSync(bin, ["--version"], options), `${pkg.version}\n`);
  writeSuite(cwd);
  const plan = execFileSync(bin, ["plan", ".", "search"], options);
  assert.equal(JSON.parse(plan).runs.length, 12);
  const schemas = join(cwd, "node_modules/agentic-ux/schemas/v1");
  assert.deepEqual(readdirSync(schemas).sort(), ["SHA256SUMS", ...files]);
  const manifest = files
    .map((file) => {
      const hash = createHash("sha256")
        .update(readFileSync(join(schemas, file)))
        .digest("hex");
      return `${hash}  ${file}\n`;
    })
    .join("");
  assert.equal(readFileSync(join(schemas, "SHA256SUMS"), "utf8"), manifest);
  assert.equal(readFileSync("schemas/v1/SHA256SUMS", "utf8"), manifest);
  cancellationSuite(cwd);
  const offline = {
    ...options,
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(cwd, "missing") },
  };
  const run = ["run", ".", smoke, "mock"];
  const missing = spawnSync(bin, [...run, "Withheld"], offline);
  assert.equal(missing.status, 1, missing.stderr);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /playwright install --only-shell chromium/i);
  assert.doesNotMatch(missing.stderr, /Withheld|\/tmp/);
  assert.equal(spawnSync(bin, [...run, "bad", "extra"], offline).status, 2);
  assert.equal(execFileSync(bin, [...run, "first"], options), "");
  const diagnose = ["diagnose", ".", smoke];
  const diagnosis = JSON.parse(
    execFileSync(bin, [...diagnose, "first/batch"], offline),
  );
  assert.equal(diagnosis.version, 1);
  assert.equal(diagnosis.slots[0].stop, "finish");
  const verify = ["verify", ".", smoke, "mock"];
  const verified = spawnSync(bin, [...verify, "verified"], options);
  assert.equal(verified.status, 0);
  assert.ok(!verified.stdout && !verified.stderr);
  assert.equal(statSync(join(cwd, "verified")).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(join(cwd, "verified")), ["batch"]);
  const batch = "verified/batch";
  const checked = JSON.parse(execFileSync(bin, [...diagnose, batch], offline));
  assert.equal(checked.version, 2);
  assert.equal(checked.slots[0].confirmation.source, "tester");
  const findings = ["findings", ".", smoke, batch];
  const ranked = spawnSync(bin, findings, offline);
  assert.equal(ranked.status, 0);
  assert.equal(ranked.stderr, "");
  assert.ok(JSON.parse(ranked.stdout).findings.length > 0);
  const markdown = spawnSync(bin, [...findings, "--markdown"], offline);
  assert.equal(markdown.status, 0);
  assert.equal(markdown.stderr, "");
  assert.ok(markdown.stdout.startsWith(`# Ranked findings: ${smoke}\n`));
  assert.ok(!/Withheld|\/tmp/.test(ranked.stdout + markdown.stdout));
  const immediate = spawnSync(
    bin,
    ["findings", ".", smoke, "first/batch"],
    offline,
  );
  assert.equal(immediate.status, 1);
  assert.equal(immediate.stdout, "");
  assert.equal(immediate.stderr, "Findings failed\n");
  const comparison = spawnSync(
    bin,
    ["capacities", ".", smoke, batch, "Withheld"],
    offline,
  );
  assert.equal(comparison.status, 1);
  assert.equal(comparison.stdout, "");
  assert.equal(comparison.stderr, "Capacity comparison failed\n");
  const unavailable = spawnSync(bin, [...verify, "missing-browser"], offline);
  assert.equal(unavailable.status, 1);
  assert.equal(unavailable.stdout, "");
  assert.equal(unavailable.stderr, missing.stderr);
  const legacy = spawnSync(
    bin,
    ["replay", ".", smoke, batch, "legacy"],
    offline,
  );
  assert.equal(legacy.status, 1);
  assert.equal(legacy.stderr, "Replay failed\n");
  const badBatch = spawnSync(bin, [...diagnose, "Withheld/missing"], offline);
  assert.equal(badBatch.status, 1);
  assert.equal(badBatch.stdout, "");
  assert.equal(badBatch.stderr, "Diagnosis failed\n");
  const repeat = spawnSync(bin, [...run, "first"], offline);
  assert.equal(repeat.status, 1);
  assert.equal(repeat.stderr, "Run failed\n");
  const replay = ["replay", ".", smoke, "first/batch", "second"];
  assert.equal(execFileSync(bin, replay, offline), "");
  assert.equal(spawnSync(bin, replay, offline).status, 1);
  const html = ["html", "second/report.json", "out.html"];
  assert.equal(execFileSync(bin, html, offline), "");
  assert.equal(spawnSync(bin, html, offline).status, 1);
  const read = (file: string) => readFileSync(join(cwd, file), "utf8");
  assert.equal(JSON.parse(read("second/report.json")).slots[0].stop, "finish");
  assert.equal(read("out.html"), read("second/report.html"));
  for (const file of ["report.json", "report.html", "report.md"]) {
    const text = read(`first/report/${file}`);
    assert.equal(text, read(`second/${file}`));
    assert.doesNotMatch(text, /Withheld|\/tmp/);
  }
  const file = "Withheld.json";
  const before = { role: "button", name: "Withheld" };
  writeFileSync(
    join(cwd, file),
    JSON.stringify({
      version: 2,
      path: "/",
      before,
      steps: [{ action: "activate", target: before }],
      after: { role: "button", name: "Saved" },
    }),
  );
  await using baseline = createServer();
  await using candidate = createServer();
  const a = await serve(baseline);
  const b = await serve(candidate);
  const execute = (...args: string[]) =>
    promisify(execFile)(bin, args, options);
  const link = { role: "link", name: "Withheld" };
  const explore = (
    max_steps: number,
    preserve = { role: "heading", name: "Desk" },
  ) => {
    writeFileSync(
      join(cwd, "choices.json"),
      JSON.stringify({
        version: 1,
        path: "/desk",
        before: link,
        goal: { role: "heading", name: "Saved" },
        preserve,
        choices: [{ ...link, path: "/saved" }],
        max_steps,
        require_reload: true,
      }),
    );
    return execute("explore", a, "choices.json");
  };
  const explored = await explore(2);
  assert.equal(explored.stderr, "");
  assert.deepEqual(JSON.parse(explored.stdout), {
    version: 1,
    outcome: "pass",
    evidence: { completed_steps: 1, reloaded: true },
  });
  await assert.rejects(explore(1), {
    code: 3,
    stderr: "",
    stdout:
      '{"version":1,"outcome":"unverified","evidence":{"completed_steps":1,"reloaded":false}}\n',
  });
  await assert.rejects(explore(2, { role: "button", name: "Original" }), {
    code: 1,
    stderr: "",
    stdout:
      '{"version":1,"outcome":"failure","evidence":{"completed_steps":1,"reloaded":false}}\n',
  });
  await assert.rejects(execute("explore", a, file), {
    code: 2,
    stdout: "",
    stderr: "Invalid app input\n",
  });
  const app = await execute("app", a, file);
  assert.equal(app.stderr, "");
  assert.deepEqual(JSON.parse(app.stdout), {
    version: 2,
    outcome: "pass",
    evidence: {
      before: true,
      completed_steps: 1,
      afterChecked: true,
      after: true,
    },
  });
  await assert.rejects(execute("visual", a, a, file), {
    code: 2,
    stdout: "",
    stderr: "Invalid visual input\n",
  });
  const visual = await execute("visual", a, b, file);
  assert.equal(visual.stderr, "");
  assert.deepEqual(JSON.parse(visual.stdout), {
    version: 1,
    views: [390, 1280].map((width) => ({
      width,
      height: 720,
      status: "identical",
      changed_pixels: 0,
    })),
  });
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
