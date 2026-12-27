import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { writeHtml } from "../src/html.ts";

const revision = "a".repeat(64);
const attempt = "00000000-0000-4000-8000-000000000001";

function counts(denominator: number, pass: boolean, infrastructure: boolean) {
  return {
    success: { numerator: Number(pass), denominator },
    friction: { numerator: Number(pass), denominator },
    blockers: { numerator: 0, denominator },
    infrastructure_failures: { numerator: Number(infrastructure), denominator },
    missing_observations: {
      numerator: denominator - Number(pass),
      denominator,
    },
  };
}

function report(provider?: string, suite_revision = revision, pass = true) {
  const groups = [
    "novice-shopper",
    "experienced-shopper",
    "exploratory-shopper",
  ].flatMap((persona_id) =>
    ["baseline", "comparison"].map((model) => ({
      scenario_id: "cancel-order",
      persona_id,
      model,
    })),
  );
  return {
    version: 1,
    experiment_id: "order-cancellation",
    ...(provider === undefined ? {} : { provider }),
    suite_revision,
    overall: counts(12, pass, true),
    groups: groups.map((group, i) => ({
      ...group,
      metrics: counts(2, i === 0 && pass, i === 1),
    })),
    slots: groups.flatMap((group, i) =>
      [1, 2].map((repetition) => {
        const position = i * 2 + repetition;
        const run_id = `${suite_revision}-${position}`;
        const saved = position === 1 && pass;
        const error = position === 3;
        return {
          ...group,
          run_id,
          suite_revision,
          repetition,
          attempt_id: saved
            ? attempt
            : error
              ? "00000000-0000-4000-8000-000000000003"
              : null,
          duration_ms: saved || error ? 150 : null,
          step_count: saved ? 1 : error ? 0 : null,
          outcome: saved ? "pass" : error ? "infrastructure_failure" : "absent",
          stop: saved ? "blocked" : error ? "browser-error" : null,
          evidence_refs: saved ? [`${run_id}-initial`, `${run_id}-step-1`] : [],
        };
      }),
    ),
  };
}

function directory(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "html-report-"));
  t.after(() => rmSync(root, { recursive: true }));
  const path = (name: string) => join(root, name);
  return {
    path,
    save(name: string, value: unknown) {
      writeFileSync(path(name), JSON.stringify(value));
      return path(name);
    },
  };
}

test("the API and CLI produce identical private standalone reports without attempt IDs", (t) => {
  const { path, save } = directory(t);
  const input = save("report.json", report());
  const output = path("report.html");
  const second = path("second.html");
  const previousMask = process.umask(0o200);
  try {
    writeHtml(input, output);
  } finally {
    process.umask(previousMask);
  }
  const run = spawnSync(process.execPath, ["src/html.ts", input, second], {
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const html = readFileSync(output, "utf8");
  assert.equal(html, readFileSync(second, "utf8"));
  for (const file of [output, second])
    assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /Provider[\s\S]*unknown/i);
  assert.match(html, /Tester friction/);
  assert.match(html, /1\/12/);
  assert.doesNotMatch(
    html,
    /00000000-0000-4000-8000-00000000000[13]|attempt_id/,
  );
  assert.throws(() => writeHtml(input, output));
  assert.equal(readFileSync(output, "utf8"), html);
});

test("comparison pairs the same plan and revision only under the same known provider", (t) => {
  const { path, save } = directory(t);
  const first = save("first.json", report("mock"));
  const second = save("second.json", report("mock", revision, false));
  const output = path("pair.html");
  for (const invalid of [
    report("llama"),
    report(),
    report("mock", "b".repeat(64)),
    { ...report("mock"), experiment_id: "order-cancellation-smoke" },
  ]) {
    assert.throws(() =>
      writeHtml(first, output, save("invalid.json", invalid)),
    );
    assert.throws(() => statSync(output), { code: "ENOENT" });
  }
  const run = spawnSync(
    process.execPath,
    ["src/html.ts", first, output, second],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const html = readFileSync(output, "utf8");
  assert.match(html, /Report A/);
  assert.match(html, /Report B/);
  assert.match(html, /plumbing/);
  assert.match(html, /descriptive/i);
  assert.match(html, /0\/12/);
});

test("a valid one-slot smoke report renders alone but cannot be paired with itself", (t) => {
  const { path, save } = directory(t);
  const sample = report("mock");
  const overall = counts(1, true, false);
  const file = save("smoke.json", {
    ...sample,
    experiment_id: "order-cancellation-smoke",
    overall,
    slots: [sample.slots[0]],
    groups: [{ ...sample.groups[0], metrics: overall }],
  });
  writeHtml(file, path("smoke.html"));
  assert.match(readFileSync(path("smoke.html"), "utf8"), /1\/1/);
  assert.throws(() => writeHtml(file, path("pair.html"), file));
  assert.throws(() => statSync(path("pair.html")), { code: "ENOENT" });
});

test("HTML pairs revised reports only with the same provider and instruction revision", (t) => {
  const { path, save } = directory(t);
  const first = save("first.json", report("llama-v2"));
  const output = path("pair.html");
  for (const provider of ["llama", "ollama-v2"]) {
    const invalid = save(`${provider}.json`, report(provider, revision, false));
    assert.throws(() => writeHtml(first, output, invalid));
    assert.throws(() => statSync(output), { code: "ENOENT" });
  }
  writeHtml(
    first,
    output,
    save("second.json", report("llama-v2", revision, false)),
  );
  assert.match(
    readFileSync(output, "utf8"),
    /Provider: <strong>llama-v2<\/strong>/,
  );
});

test("unsafe and inconsistent inputs never create output or expose rejected content", (t) => {
  const { path, save } = directory(t);
  const good = save("valid.json", report("ollama"));
  const target = path("report.html");
  const canary = "<script src=https://example.invalid>PRIVATE</script>";
  const extra = save("extra.json", { ...report("ollama"), trace: canary });
  const badCounts = save("counts.json", {
    ...report("ollama"),
    overall: counts(1, true, false),
  });
  const badEvidence = report("ollama");
  badEvidence.slots[0].evidence_refs = [canary];
  save("evidence.json", badEvidence);
  save("version.json", { ...report("ollama"), version: 2 });
  writeFileSync(path("large.json"), Buffer.alloc(1024 * 1024 + 1, 32));
  writeFileSync(
    path("bad-utf8.json"),
    Buffer.concat([Buffer.from([0xff]), readFileSync(good)]),
  );
  writeFileSync(path("malformed.json"), canary);
  symlinkSync(good, path("link.json"));
  symlinkSync(path("."), path("parent"), "dir");
  for (const invalid of [
    extra,
    badCounts,
    ...[
      "evidence.json",
      "version.json",
      "large.json",
      "bad-utf8.json",
      "link.json",
      "parent/valid.json",
      ".",
    ].map(path),
  ]) {
    assert.throws(() => writeHtml(invalid, target));
    assert.throws(() => statSync(target), { code: "ENOENT" });
  }
  assert.throws(() => writeHtml(good, path("parent/report.html")));
  symlinkSync(target, path("link.html"));
  assert.throws(() => writeHtml(good, path("link.html")));
  assert.throws(() => statSync(target), { code: "ENOENT" });
  assert.throws(() => writeHtml(path("malformed.json"), target), {
    message: "Invalid report input",
  });
  const run = spawnSync(process.execPath, ["src/html.ts", extra, target], {
    encoding: "utf8",
  });
  assert.equal(run.status, 1);
  assert.equal(run.stdout + run.stderr, "HTML report failed\n");
});

test("offline Chromium can filter and inspect paired slots by keyboard at 320 pixels", async (t) => {
  const { path, save } = directory(t);
  const output = path("paired.html");
  writeHtml(
    save("a.json", report("ollama")),
    output,
    save("b.json", report("ollama", revision, false)),
  );
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    offline: true,
    viewport: { width: 320, height: 700 },
  });
  page.setDefaultTimeout(5000);
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const url = pathToFileURL(output).href;
  await page.goto(url);
  assert.equal(await page.getByText("Provider:", { exact: false }).count(), 2);
  const group = page.getByRole("combobox", { name: "Group" });
  const finding = page.getByRole("combobox", { name: "Finding" });
  assert.equal(
    await page.getByRole("status").textContent(),
    "Showing 12 of 12 planned slots.",
  );
  await page.keyboard.press("Tab");
  assert.equal(
    await page
      .getByRole("link", { name: "Review planned slots" })
      .evaluate((element) => element === document.activeElement),
    true,
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(
    await group.evaluate(
      (element) =>
        element === document.activeElement &&
        getComputedStyle(element).outlineStyle === "solid",
    ),
    true,
  );
  await page.keyboard.press("ArrowDown");
  assert.equal(
    await page.getByRole("status").textContent(),
    "Showing 2 of 12 planned slots.",
  );
  assert.equal(
    await page
      .getByText("Selected group: cancel-order / novice-shopper / baseline")
      .isVisible(),
    true,
  );
  await page.keyboard.press("Tab");
  assert.equal(
    await finding.evaluate((element) => element === document.activeElement),
    true,
  );
  await page.keyboard.press("ArrowDown");
  assert.equal(
    await page.getByRole("status").textContent(),
    "Showing 1 of 12 planned slots.",
  );
  const slot = page.getByRole("article");
  assert.equal(await slot.count(), 1);
  assert.match(
    await slot.locator("summary").innerText(),
    /A: Success · Tester friction\s+B: Absent · Missing observations/,
  );
  await page.keyboard.press("Tab");
  assert.equal(
    await slot
      .locator("summary")
      .evaluate((element) => element === document.activeElement),
    true,
  );
  await page.keyboard.press("Enter");
  assert.equal(
    await slot.getByText(`${revision}-1-initial`, { exact: true }).isVisible(),
    true,
  );
  assert.equal(await slot.getByRole("link").count(), 0);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  for (const control of [group, finding, slot.locator("summary")]) {
    const bounds = await control.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
  }
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("End");
  assert.equal(
    await page.getByRole("status").textContent(),
    "Showing 0 of 12 planned slots.",
  );
  assert.equal(
    await page.getByText("No planned slots match these filters.").isVisible(),
    true,
  );
  assert.equal(
    await page
      .getByRole("region", { name: "Overall findings" })
      .getByText("1/12", { exact: true })
      .count(),
    4,
  );
  assert.deepEqual(requests, [url]);
  assert.deepEqual(errors, []);
});

test("without JavaScript, offline Chromium shows both reports and native drill-down", async (t) => {
  const { path, save } = directory(t);
  const output = path("paired.html");
  writeHtml(
    save("a.json", report("llama")),
    output,
    save("b.json", report("llama", revision, false)),
  );
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    offline: true,
    javaScriptEnabled: false,
  });
  await page.goto(pathToFileURL(output).href);
  assert.equal(await page.getByRole("combobox").count(), 0);
  assert.equal(await page.getByRole("article").count(), 12);
  const overall = page.getByRole("region", { name: "Overall findings" });
  const a = await overall
    .getByRole("heading", { name: "Report A" })
    .boundingBox();
  const b = await overall
    .getByRole("heading", { name: "Report B" })
    .boundingBox();
  assert.ok(a && b && a.y === b.y && a.x < b.x);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(
    await page.getByText(`${revision}-1-initial`, { exact: true }).isVisible(),
    true,
  );
});
