import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
