import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

test("checkout command rejects a manifest-shaped download with mismatched bytes without leaking paths", (t) => {
  const root = mkdtempSync(join(tmpdir(), "todomvc-private-canary-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of [
    "app.js",
    "base.css",
    "base.js",
    "controller.js",
    "helpers.js",
    "index.css",
    "index.html",
    "model.js",
    "store.js",
    "template.js",
    "view.js",
  ])
    writeFileSync(join(root, name), "unverified-canary");
  const run = spawnSync(process.execPath, ["src/todomvc.ts", root, root], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(run.status, 1);
  assert.equal(run.stderr, "");
  assert.equal(JSON.parse(run.stdout).error, "asset-verification-failed");
  assert.doesNotMatch(run.stdout, /canary/);
});

const shell = `<!doctype html><meta charset="utf-8">
<section class="todoapp">
  <input class="new-todo" placeholder="What needs to be done?">
  <ul class="todo-list"></ul>
</section>
<p>private-page-canary</p><script src="app.js"></script>
<script src="extras.js"></script><script src="app.js?unexpected"></script>`;

function fixture(
  mode:
    | "persist"
    | "forget"
    | "unknown"
    | "dirty"
    | "hidden"
    | "transparent-input"
    | "transparent-toggle"
    | "reversed"
    | "missing",
) {
  return new Map([
    ["index.html", Buffer.from(shell)],
    [
      "extras.js",
      Buffer.from(`document.querySelector('.todo-list').remove();`),
    ],
    [
      "app.js",
      Buffer.from(`
        if (document.currentScript.src.includes('?')) document.querySelector('.todo-list').remove();
        const list = document.querySelector('.todo-list');
        const input = document.querySelector('.new-todo');
        const reloaded = sessionStorage.visited === 'yes';
        sessionStorage.visited = 'yes';
        const mode = ${JSON.stringify(mode)};
        if (mode === 'transparent-input') input.style.opacity = '0';
        function add(title, checked = false) {
          const row = document.createElement('li');
          row.innerHTML = '<input class="toggle" type="checkbox"><label></label>';
          row.querySelector('label').textContent = title;
          const box = row.querySelector('input');
          if (mode === 'transparent-toggle') box.style.opacity = '0';
          box.checked = checked;
          box.addEventListener('change', save);
          if (mode === 'missing' && list.children.length) return;
          if (mode === 'reversed') list.prepend(row);
          else list.append(row);
        }
        function save() {
          localStorage.items = JSON.stringify(Array.from(list.children, row => [
            row.querySelector('label').textContent, row.querySelector('input').checked
          ]));
        }
        if (mode === 'dirty') add('secret-existing-item');
        if (mode === 'persist' && reloaded) {
          for (const item of JSON.parse(localStorage.items || '[]')) add(...item);
        } else if (mode === 'persist' && localStorage.items) {
          add('isolation-canary');
        }
        if (mode === 'unknown' && reloaded) list.remove();
        if (mode === 'hidden' && reloaded) {
          for (const item of JSON.parse(localStorage.items || '[]')) add(...item);
          list.hidden = true;
        }
        input.addEventListener('keydown', event => {
          if (event.key !== 'Enter' || !input.value) return;
          add(input.value);
          input.value = '';
          save();
        });
      `),
    ],
  ]);
}

test("scripted viewport runs link projected observations and isolate browser storage", async (t) => {
  const { runTodoMvc } = await import("../src/todomvc.ts");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const runs = await runTodoMvc(browser, fixture("persist"));
  assert.deepEqual(
    runs.map(({ viewport }) => viewport),
    [
      { width: 390, height: 720 },
      { width: 1280, height: 720 },
    ],
  );
  assert.equal(new Set(runs.map(({ run_id }) => run_id)).size, 2);
  for (const run of runs) {
    assert.equal(run.outcome, "pass");
    assert.equal(run.reason, "persisted");
    assert.deepEqual(run.evidence_gaps, []);
    assert.deepEqual(
      run.observations.map(({ stage }) => stage),
      ["initial", "before-completion", "after-completion", "after-refresh"],
    );
    assert.deepEqual(
      run.observations.map(({ evidence_ref }) => run.evidence[evidence_ref]),
      [
        { list: "empty", target: "missing", untouched: "missing" },
        {
          list: "present",
          target: "unchecked",
          untouched: "unchecked",
          targetFirst: true,
        },
        { list: "present", target: "checked", untouched: "unchecked" },
        { list: "present", target: "checked", untouched: "unchecked" },
      ],
    );
    assert.ok(
      run.observations.every(({ evidence_ref }) =>
        evidence_ref.startsWith(run.run_id),
      ),
    );
  }
  assert.doesNotMatch(JSON.stringify(runs), /canary|Pack lunch|Water plants/);
});

test("invisible controls without a visible substitute block the run before use", async (t) => {
  const { runTodoMvc } = await import("../src/todomvc.ts");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const mode of ["transparent-input", "transparent-toggle"] as const) {
    for (const run of await runTodoMvc(browser, fixture(mode))) {
      assert.equal(run.outcome, "blocked");
      assert.equal(run.reason, "unrecognized-ui");
      assert.equal(
        run.observations.at(-1)?.stage,
        mode === "transparent-input" ? "initial" : "before-completion",
      );
    }
  }
});

test("an out-of-order or incomplete fixture blocks the start before any toggle", async (t) => {
  const { runTodoMvc } = await import("../src/todomvc.ts");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const mode of ["reversed", "missing"] as const) {
    for (const run of await runTodoMvc(browser, fixture(mode))) {
      assert.equal(run.outcome, "blocked");
      assert.equal(run.reason, "setup-not-observed");
      assert.deepEqual(
        run.observations.map(({ stage }) => stage),
        ["initial", "before-completion"],
      );
    }
  }
});

test("concurrent runs distinguish a refresh finding from unavailable evidence", async (t) => {
  const { runTodoMvc } = await import("../src/todomvc.ts");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const [forgot, unknown, hidden, dirty, blocked] = await Promise.all([
    runTodoMvc(browser, fixture("forget")),
    runTodoMvc(browser, fixture("unknown")),
    runTodoMvc(browser, fixture("hidden")),
    runTodoMvc(browser, fixture("dirty")),
    runTodoMvc(browser, new Map()),
  ]);
  for (const run of forgot) {
    assert.equal(run.outcome, "fail");
    assert.equal(run.reason, "empty-after-refresh");
    assert.deepEqual(run.evidence[run.observations.at(-1)!.evidence_ref], {
      list: "empty",
      target: "missing",
      untouched: "missing",
    });
    assert.deepEqual(run.evidence_gaps, []);
  }
  for (const run of [...unknown, ...hidden]) {
    assert.equal(run.outcome, "blocked");
    assert.equal(run.reason, "unrecognized-ui");
    assert.deepEqual(run.evidence_gaps, ["after-refresh"]);
  }
  for (const run of dirty) {
    assert.equal(run.outcome, "blocked");
    assert.equal(run.reason, "unrecognized-ui");
    assert.deepEqual(
      run.observations.map(({ stage }) => stage),
      ["initial"],
    );
  }
  for (const run of blocked) {
    assert.equal(run.outcome, "blocked");
    assert.equal(run.reason, "start-unavailable");
    assert.deepEqual(run.evidence, {});
  }
  assert.doesNotMatch(
    JSON.stringify([forgot, unknown, hidden, dirty, blocked]),
    /canary|secret-existing-item/,
  );
  await browser.close();
  for (const run of await runTodoMvc(browser, fixture("persist"))) {
    assert.equal(run.outcome, "infrastructure_failure");
    assert.equal(run.reason, "browser-failure");
  }
});
