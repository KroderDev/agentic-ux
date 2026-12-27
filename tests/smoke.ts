import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };

const cwd = mkdtempSync(join(tmpdir(), "agentic-ux-"));
try {
  execFileSync("pnpm", ["pack", "--pack-destination", cwd]);
  execFileSync(
    "npm",
    [
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      `./agentic-ux-${pkg.version}.tgz`,
    ],
    { cwd },
  );
  const bin = join(cwd, "node_modules/.bin/agentic-ux");
  const options = { cwd, encoding: "utf8" } as const;
  assert.match(execFileSync(bin, ["--help"], options), /Usage: agentic-ux/);
  assert.equal(execFileSync(bin, ["--version"], options), `${pkg.version}\n`);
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
