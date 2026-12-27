import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { writeSuite } from "./suite.ts";
import { cancellationSuite, smoke } from "./cancellation.ts";

const cwd = mkdtempSync(join(tmpdir(), "agentic-ux-"));
const pnpm = process.env.npm_execpath ?? "pnpm";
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
    ...pkg.files.filter((path) => /^dist\/[a-z-]+\.js$/.test(path)),
    ...["SHA256SUMS", ...files].map((path) => `schemas/v1/${path}`),
  ].map((path) => `package/${path}`);
  const entries = execFileSync("tar", ["-tzf", archive], {
    cwd,
    encoding: "utf8",
  });
  assert.deepEqual(entries.trimEnd().split("\n").sort(), inventory.sort());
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
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
