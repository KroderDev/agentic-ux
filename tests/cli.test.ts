import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { experiment, writeSuite } from "./suite.ts";
import pkg from "../package.json" with { type: "json" };

function cli(...args: string[]) {
  return spawnSync(process.execPath, ["src/cli.ts", ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
}

function suite(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "suite-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeSuite(root);
  return root;
}

function success(...args: string[]) {
  const result = cli(...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

test("validate and list report only status and sorted IDs", (t) => {
  const root = suite(t);
  assert.deepEqual(success("validate", root), { valid: true });
  assert.deepEqual(success("list", root), {
    scenarios: ["lookup"],
    personas: ["casual", "expert", "new"],
    experiments: ["search"],
  });
});

function invalid(pattern: RegExp, ...args: string[]) {
  const result = cli(...args);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, pattern);
  assert.ok(!result.stderr.includes(args[1]));
  assert.doesNotMatch(result.stderr, /Withheld/);
}

test("suite errors identify the offending input without exposing content", (t) => {
  const root = suite(t);
  const file = join(root, "experiments/search.yaml");
  writeFileSync(file, experiment.replace("lookup", "unknown"));
  invalid(/experiments\/search.yaml: .*scenario.*unknown/, "list", root);
  writeFileSync(file, experiment.replace("expert", "unknown"));
  invalid(/experiments\/search.yaml: .*persona.*unknown/, "validate", root);
  writeFileSync(file, "[Withheld");
  invalid(/experiments\/search.yaml: Invalid YAML/, "validate", root);
  writeFileSync(file, "*Withheld");
  invalid(/experiments\/search.yaml: Invalid YAML/, "validate", root);
  rmSync(file);
  invalid(/experiments: .*empty/i, "validate", root);
  writeFileSync(file, experiment);
  writeFileSync(join(root, "assertions/extra.yaml"), "scenario_id: extra");
  invalid(/assertions\/extra.yaml: Invalid assertions/, "validate", root);
  rmSync(join(root, "personas"), { recursive: true });
  invalid(/personas: /, "validate", root);
});

test("scenarios and assertions must be paired both ways", (t) => {
  const root = suite(t);
  writeFileSync(
    join(root, "assertions/extra.yaml"),
    `version: 1
scenario_id: extra
checks: [{id: found, expected: Withheld}]
failure: [Missing]
blocked: [Unavailable]
evidence: [Screenshot]`,
  );
  invalid(/assertions\/extra.yaml: .*scenario/, "validate", root);
  rmSync(join(root, "assertions/lookup.yaml"));
  invalid(/scenarios\/lookup.md: .*assertions/, "validate", root);
});

test("suite inputs cannot link outside the suite", (t) => {
  const root = suite(t);
  const other = suite(t);
  for (const path of ["personas/new.md", "personas"]) {
    rmSync(join(root, path), { recursive: true });
    symlinkSync(join(other, path), join(root, path));
    invalid(new RegExp(`${path}: `), "validate", root);
  }
});

test("plan expands the selected inputs in experiment order with stable run IDs", (t) => {
  const root = suite(t);
  const plan = success("plan", root, "search");
  assert.match(plan.suite_revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(plan).sort(), [
    "experiment_id",
    "runs",
    "suite_revision",
    "version",
  ]);
  assert.equal(plan.version, 1);
  assert.equal(plan.experiment_id, "search");
  assert.equal(plan.runs.length, 12);
  const ids = new Set();
  for (const [index, run] of plan.runs.entries()) {
    assert.match(run.run_id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    ids.add(run.run_id);
    assert.deepEqual(run, {
      run_id: run.run_id,
      scenario_id: "lookup",
      persona_id: ["new", "expert", "casual"][Math.floor(index / 4)],
      model: index % 4 < 2 ? "standard" : "alternate",
      repetition: (index % 2) + 1,
      budget: { max_steps: 20, timeout_seconds: 180 },
    });
  }
  assert.equal(ids.size, 12);
  const other = suite(t);
  writeFileSync(
    join(other, "experiments/extra.yaml"),
    experiment.replace("search", "extra"),
  );
  writeFileSync(join(other, "README.md"), "Ignored");
  assert.deepEqual(success("plan", other, "search"), plan);
  appendFileSync(join(other, "assertions/lookup.yaml"), "\n");
  const changed = success("plan", other, "search");
  assert.notEqual(changed.suite_revision, plan.suite_revision);
  assert.ok(
    changed.runs.every(({ run_id }: { run_id: string }) => !ids.has(run_id)),
  );
  assert.deepEqual(success("plan", root, "search"), plan);
});

test("plan rejects unknown IDs and oversized products before expansion", (t) => {
  const root = suite(t);
  invalid(/experiments: unknown experiment/, "plan", root, "../search");
  writeFileSync(
    join(root, "experiments/search.yaml"),
    experiment.replace("repetitions: 2", "repetitions: 9007199254740991"),
  );
  invalid(/experiments\/search.yaml: .*10000/, "plan", root, "search");
});

test("invalid arguments fail with usage guidance on stderr", () => {
  for (const args of [
    ["--unknown"],
    ["run"],
    ["--help", "extra"],
    ["validate"],
    ["plan", "."],
    ["list", ".", "extra"],
  ]) {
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
