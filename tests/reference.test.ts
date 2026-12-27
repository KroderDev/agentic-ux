import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { writeSuite } from "./suite.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createBrowserAdapter } from "../src/browser.ts";
import { startShop } from "../src/shop.ts";
import { probe } from "../src/probes.ts";
import { evaluateProbe, reviewed } from "../src/reference-evaluation.ts";
import { runMatrix } from "../src/reference-matrix.ts";
import { loadSuite } from "../src/suite.ts";

test("the matrix revision binds the validated snapshot of each scenario and its assertions", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "suite-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  writeSuite(root);
  const snapshot = loadSuite(root);
  const revision = snapshot.caseRevision(["lookup"]);
  assert.throws(() => snapshot.caseRevision(["missing"]), /Unknown scenario/);
  const path = join(root, "scenarios/lookup.md");
  const source = await readFile(path, "utf8");
  await writeFile(path, source.replace("book", "pen"));
  const changed = loadSuite(root).caseRevision(["lookup"]);
  assert.notEqual(changed, revision);
  const assertions = join(root, "assertions/lookup.yaml");
  await writeFile(
    assertions,
    (await readFile(assertions, "utf8")).replace("Withheld", "Different"),
  );
  assert.notEqual(loadSuite(root).caseRevision(["lookup"]), changed);
  assert.equal(snapshot.caseRevision(["lookup"]), revision);
});

test("the checkout command with unreviewed suite inputs withholds every verdict", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "suite-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  writeSuite(root);
  for (const path of ["scenarios/lookup.md", "assertions/lookup.yaml"]) {
    const source = await readFile(join(root, path), "utf8");
    for (const id of [
      "cancel-order",
      "search-catalog",
      "recover-cart-quantity",
      "find-return-policy",
      "update-email-preferences",
    ])
      await writeFile(
        join(root, path.replace("lookup", id)),
        source.replace("lookup", id),
      );
  }
  const command = join(import.meta.dirname, "../src/reference-matrix.ts");
  const output = spawnSync(process.execPath, [command, root], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(output.status, 1);
  assert.doesNotMatch(output.stdout, /Withheld|127\.0\.0\.1|Bearer|suite-/);
  const report = JSON.parse(output.stdout);
  assert.equal(report.cases.length, 10);
  for (const { result, gaps } of report.cases) {
    assert.equal(result.outcome, "unverified");
    assert.deepEqual(result.findings, []);
    assert.ok(gaps.length >= 2);
  }
});

test("all ten independent controls expose observed outcomes and resolvable evidence", async (t) => {
  const { artifactRoot } = await setup(t);
  const report = await runMatrix(
    artifactRoot,
    reviewed,
    "f26b390c410da5733470290d1a3f7d5360599b31cda0d1df47a355fde9ebc05f",
  );
  assert.equal(new Set(report.cases.map((c) => c.result.run_id)).size, 10);
  assert.deepEqual(
    report.cases.map((c) => c.result.outcome),
    Array(5).fill(["pass", "failure"]).flat(),
  );
  for (const { result, evidence, gaps } of report.cases) {
    assert.equal(result.suite_revision, reviewed);
    for (const observation of result.observations)
      assert.ok(Object.hasOwn(evidence, observation.evidence_ref));
    if (result.scenario_id === "search-catalog" && result.outcome === "failure")
      assert.deepEqual(
        gaps.map((g) => g.check_id),
        ["target-details-open", "cart-stays-empty"],
      );
    else assert.deepEqual(gaps, []);
  }
});

test("quantity probe captures rejection then persistent sand removal", async (t) => {
  const { shop, browser } = await setup(t);
  const steps = await shop.withSession("quantity-drops-other-line", (session) =>
    browser(session, ({ ui, fields }) =>
      probe("recover-cart-quantity", ui, fields),
    ),
  );
  assert.deepEqual(steps[1]?.state, [
    "cart",
    "navy-1",
    "sand-1",
    "quantity",
    "range-error",
    "submit",
    "draft-0",
  ]);
  assert.deepEqual(
    steps.slice(2).map((s) => s.state),
    Array(2).fill(["cart", "navy-2", "quantity", "draft", "submit", "draft-2"]),
  );
  const evaluate = (trace = steps, revision = reviewed) =>
    evaluateProbe("recover-cart-quantity", trace, revision);
  assert.deepEqual(
    evaluate().map((f) => f.verdict),
    ["pass", "pass", "failure"],
  );
  assert.deepEqual(evaluate(steps.slice(0, 3)), []);
  assert.deepEqual(evaluate(steps, "stale"), []);
  steps[1].state = [];
  assert.deepEqual(evaluate(), []);
});

test("saving preferences persists the collateral change only in that account", async (t) => {
  const { shop, browser } = await setup(t);
  await shop.withSession(
    "email-preferences-disables-order-updates",
    (session) =>
      browser(session, async ({ ui, fields }) => {
        const trace = await probe("update-email-preferences", ui, fields);
        assert.deepEqual(
          trace.slice(-2).map((s) => s.state),
          Array(2).fill([
            "preferences",
            "signed-in",
            "marketing-off",
            "updates-off",
            "enable",
            "save",
          ]),
        );
        await shop.withSession(
          "email-preferences-disables-order-updates",
          (next) =>
            browser(next, async (other) => {
              assert.match(await other.ui.read(), /Marketing emails: on/);
              assert.match(await other.ui.read(), /Order updates: on/);
            }),
        );
      }),
  );
});

test("the returns probe captures the actual shipping destination and empty cart", async (t) => {
  const { shop, browser } = await setup(t);
  const trace = await shop.withSession(
    "return-policy-wrong-destination",
    (session) =>
      browser(session, ({ ui, fields }) =>
        probe("find-return-policy", ui, fields),
      ),
  );
  assert.deepEqual(trace.at(-1)?.state, [
    "shipping",
    "guest",
    "empty",
    "delivery",
  ]);
});

test("search omission affects results alone and the sand item remains searchable", async (t) => {
  const { shop, browser } = await setup(t);
  await shop.withSession("search-target-omitted", (session) =>
    browser(session, async ({ ui, fields }) => {
      const steps = await probe("search-catalog", ui, fields);
      assert.deepEqual(
        steps.map((s) => s.state),
        [
          [
            "catalog",
            "guest",
            "empty",
            "navy",
            "sand",
            "search",
            "submit",
            "blank",
          ],
          [
            "results",
            "guest",
            "empty",
            "query",
            "none",
            "search",
            "submit",
            "blank",
          ],
        ],
      );
      await fields.fill("Search catalog", "sand");
      await ui.click("button", "Search");
      await ui.click("link", "Canvas Tote, Sand — TOTE-SAND");
      assert.match(await ui.read(), /Product details/);
    }),
  );
});

async function setup(t: TestContext) {
  const artifactRoot = await mkdtemp(join(tmpdir(), "matrix-"));
  const shop = await startShop();
  t.after(async () => {
    await shop.close();
    await rm(artifactRoot, { recursive: true, force: true });
  });
  const browser = createBrowserAdapter({ origin: shop.origin, artifactRoot });
  return { shop, browser, artifactRoot };
}

test("overlapping carts retain independent saved quantities and drafts", async (t) => {
  const { shop, browser } = await setup(t);
  await shop.withSession("quantity-clean", (a) =>
    browser(a, async ({ ui, fields }) => {
      assert.match(await ui.read(), /TOTE-SAND: saved 1/);
      assert.equal(await fields.value("Navy quantity"), "0");
      await assert.rejects(fields.fill("Navy quantity", "private"));
      await fields.fill("Navy quantity", "2");
      await ui.click("button", "Save quantity");
      await shop.withSession("quantity-clean", (b) =>
        browser(b, async (other) => {
          assert.equal(await other.fields.value("Navy quantity"), "0");
          assert.match(await other.ui.read(), /TOTE-NAVY: saved 1/);
          await other.ui.click("button", "Save quantity");
          assert.match(await other.ui.read(), /1 to 5/);
          await ui.reload();
          assert.match(await ui.read(), /TOTE-NAVY: saved 2/);
          assert.doesNotMatch(await ui.read(), /1 to 5/);
        }),
      );
    }),
  );
});
