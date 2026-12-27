import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };

function cli(...args: string[]) {
  return spawnSync(process.execPath, ["src/cli.ts", ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
}

test("invalid arguments fail with usage guidance on stderr", () => {
  for (const args of [["--unknown"], ["run"], ["--help", "extra"]]) {
    const result = cli(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /agentic-ux --help/);
  }
});

test("version flags print only the package version", () => {
  for (const option of ["-v", "--version"]) {
    const result = cli(option);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${pkg.version}\n`);
    assert.equal(result.stderr, "");
  }
});

test("no arguments and help flags show available options", () => {
  for (const args of [[], ["--help"], ["-h"]]) {
    const result = cli(...args);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /Usage: agentic-ux/);
    assert.match(result.stdout, /--version/);
  }
});
