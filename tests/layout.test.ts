import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { chromium } from "playwright";
import { observeLayout } from "../src/layout.ts";

test("unavailable shift metrics leave measured overflow intact", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 720 },
    });
    await page.setContent('<main id="target">Private text</main>');
    await page.evaluate(() =>
      Reflect.deleteProperty(window, "PerformanceObserver"),
    );
    const finish = await observeLayout(page);
    await page.locator("main").evaluate((main) => (main.style.width = "500px"));
    const result = await finish();
    assert.deepEqual(result.shifts, { status: "unsupported" });
    assert.deepEqual(result.findings, ["horizontal-overflow"]);
    assert.equal(result.after.overflow, 118);
    assert.doesNotMatch(JSON.stringify(result), /Private text/);
  } finally {
    await browser.close();
  }
});

test("layout controls isolate delayed movement from click feedback at both widths", () => {
  const output = execFileSync(process.execPath, ["src/layout.ts"], {
    encoding: "utf8",
    timeout: 30000,
  });
  const report = JSON.parse(output);
  assert.equal(report.version, 1);
  assert.match(report.fixtureRevision, /^[a-f0-9]{64}$/);
  assert.equal(report.measurements.length, 4);
  for (const [index, run] of report.measurements.entries()) {
    const width = index < 2 ? 390 : 1280;
    const delayed = index % 2 === 1;
    assert.equal(run.condition, delayed ? "delayed-content" : "clean");
    assert.deepEqual(run.before.viewport, { width, height: 720 });
    assert.deepEqual(run.after.viewport, run.before.viewport);
    assert.equal(run.before.overflow, 0);
    assert.equal(run.after.overflow, index === 1 ? 110 : 0);
    assert.deepEqual(run.after.target, {
      ...run.before.target,
      y: run.before.target.y + (delayed ? 120 : 0),
    });
    assert.equal(run.shifts.status, "supported");
    assert.equal(run.shifts.entries.length, delayed ? 2 : 1);
    const click = run.shifts.entries.at(-1);
    assert.equal(click.hadRecentInput, true);
    assert.ok(click.value > 0);
    if (delayed) {
      assert.equal(run.shifts.entries[0].hadRecentInput, false);
      assert.ok(run.shifts.score > 0.01);
      assert.equal(run.shifts.score, run.shifts.entries[0].value);
      assert.deepEqual(
        run.findings,
        width === 390
          ? ["horizontal-overflow", "unexpected-shift"]
          : ["unexpected-shift"],
      );
    } else {
      assert.equal(run.shifts.score, 0);
      assert.deepEqual(run.findings, []);
    }
  }
});
