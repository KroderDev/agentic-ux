import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

const cwd = mkdtempSync(join(tmpdir(), "agentic-ux-"));
const pnpm = process.env.npm_execpath ?? "pnpm";
try {
  execFileSync(pnpm, ["pack", "--pack-destination", cwd]);
  execFileSync("tar", ["-xzf", `agentic-ux-${pkg.version}.tgz`], { cwd });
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
  const files = [
    "assertions",
    "experiment",
    "persona",
    "result",
    "scenario",
  ].map((kind) => `${kind}.schema.json`);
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
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
