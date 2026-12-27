import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { observeKeyboard } from "../src/keyboard.ts";

const execute = promisify(execFile);
const command = fileURLToPath(new URL("../src/keyboard.ts", import.meta.url));

async function observe(args: string[] = [], env = process.env) {
  const { stdout, stderr } = await execute(
    process.execPath,
    [command, ...args],
    {
      timeout: 45_000,
      env,
    },
  );
  assert.equal(stderr, "");
  assert.equal(stdout.trim().split("\n").length, 1);
  return { stdout, report: JSON.parse(stdout) };
}

test("scoped names are observed in each fresh Chromium fixture", async () => {
  const { report } = await observe();
  assert.equal(report.version, 1);
  assert.equal(report.fixture_revision, "keyboard-fixtures-v1");
  const expected = [
    [390, 720, "clean", "pass", "name-present"],
    [390, 720, "defect", "violation", "name-empty"],
    [1280, 720, "clean", "pass", "name-present"],
    [1280, 720, "defect", "violation", "name-empty"],
  ];
  assert.equal(report.cases.length, expected.length);
  for (const [index, item] of report.cases.entries()) {
    const [width, height, variant, outcome, observation] = expected[index];
    assert.deepEqual(item.viewport, { width, height });
    assert.equal(item.variant, variant);
    assert.deepEqual(item.names, [
      {
        rule_id: "control-name",
        control: "target",
        outcome: "pass",
        observation: "name-present",
      },
      { rule_id: "control-name", control: "quantity", outcome, observation },
    ]);
  }
});

test("real keyboard traversal activates the clean target and shows a bounded barrier in the defect", async () => {
  const { stdout, report } = await observe();
  assert.doesNotMatch(
    stdout,
    /withheld-fixture-text-8c91|withheld-control-id-823a|Review order|Synthetic order quantity|<button/,
  );
  assert.equal(report.cases.length, 4);
  for (const [index, { keyboard }] of report.cases.entries()) {
    assert.equal(keyboard.rule_id, "keyboard-target");
    assert.equal(keyboard.control, "target");
    if (index % 2 === 0) {
      assert.equal(keyboard.outcome, "pass");
      assert.equal(keyboard.observation, "activated");
      assert.deepEqual(keyboard.focus_order, [
        { key: "Tab", focus: "entry" },
        { key: "Tab", focus: "other" },
        { key: "Tab", focus: "target" },
      ]);
    } else {
      assert.equal(keyboard.outcome, "violation");
      assert.equal(keyboard.observation, "focus-barrier");
      assert.deepEqual(keyboard.focus_order, [
        ...Array.from({ length: 4 }, () => ({ key: "Tab", focus: "entry" })),
        ...Array.from({ length: 4 }, () => ({
          key: "Shift+Tab",
          focus: "entry",
        })),
      ]);
    }
  }
});

test("a longer keyboard route exhausts the budget without proving a barrier", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent(
      '<button id="entry">Start</button>' +
        "<button>Other</button>".repeat(5) +
        '<button id="target" aria-pressed="false">Review order</button>',
    );
    const result = await observeKeyboard(page);
    assert.equal(result.outcome, "inconclusive");
    assert.equal(result.observation, "target-not-reached");
    assert.equal(result.focus_order.length, 8);
  } finally {
    await browser.close();
  }
});

test("each capability can run without the other", async () => {
  const { report: namesOnly } = await observe(["--names-only"]);
  for (const [index, { names, keyboard }] of namesOnly.cases.entries()) {
    assert.equal(names[1].outcome, index % 2 ? "violation" : "pass");
    assert.deepEqual(keyboard, {
      rule_id: "keyboard-target",
      control: "target",
      outcome: "unavailable",
      observation: "not-requested",
      focus_order: [],
    });
  }
  const { report: keyboardOnly } = await observe(["--keyboard-only"]);
  for (const [index, { names, keyboard }] of keyboardOnly.cases.entries()) {
    assert.equal(keyboard.outcome, index % 2 ? "violation" : "pass");
    for (const name of names) {
      assert.equal(name.outcome, "unavailable");
      assert.equal(name.observation, "not-requested");
    }
  }
});

test("missing Chromium reports unavailable without leaking diagnostic paths", async () => {
  const empty = await mkdtemp(join(tmpdir(), "keyboard-no-browser-"));
  try {
    const { stdout, report } = await observe([], {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: empty,
    });
    assert.equal(stdout.includes(empty), false);
    assert.equal(report.cases.length, 4);
    for (const { names, keyboard } of report.cases) {
      assert.deepEqual(keyboard.focus_order, []);
      for (const check of [...names, keyboard]) {
        assert.equal(check.outcome, "unavailable");
        assert.equal(check.observation, "browser-unavailable");
      }
    }
  } finally {
    await rm(empty, { recursive: true, force: true });
  }
});

test("caller-controlled fixture input is rejected", async () => {
  await assert.rejects(
    execute(process.execPath, [command, "https://example.invalid/"], {
      timeout: 5_000,
    }),
    {
      code: 2,
      stdout: "",
      stderr: "Expected --names-only or --keyboard-only\n",
    },
  );
});
