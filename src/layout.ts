import { createHash } from "node:crypto";
import { chromium, type Page } from "playwright";

async function afterPaint(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const { x, y, width, height } = document
      .getElementById("target")!
      .getBoundingClientRect();
    const root = document.documentElement;
    return {
      viewport: { width: innerWidth, height: innerHeight },
      target: { x, y, width, height },
      overflow: Math.max(0, root.scrollWidth - root.clientWidth),
    };
  });
}

export async function observeLayout(page: Page) {
  await afterPaint(page);
  const before = await geometry(page);
  const capture = await page.evaluateHandle(() => {
    if (
      !window.PerformanceObserver?.supportedEntryTypes?.includes("layout-shift")
    ) {
      return () => ({ status: "unsupported" as const });
    }
    type Shift = { value: number; hadRecentInput: boolean };
    const entries: Shift[] = [];
    let score = 0;
    let count = 0;
    function record(records: PerformanceEntry[]) {
      for (const entry of records) {
        const { value, hadRecentInput } = entry as PerformanceEntry & Shift;
        if (!hadRecentInput) score += value;
        count++;
        if (count <= 16) entries.push({ value, hadRecentInput });
      }
    }
    const observer = new PerformanceObserver((list) =>
      record(list.getEntries()),
    );
    observer.observe({ type: "layout-shift" });
    return () => {
      record(observer.takeRecords());
      observer.disconnect();
      return { status: "supported" as const, score, count, entries };
    };
  });
  return async () => {
    await afterPaint(page);
    const after = await geometry(page);
    const findings = after.overflow > 1 ? ["horizontal-overflow"] : [];
    const shifts = await capture.evaluate((stop) => stop());
    await capture.dispose();
    if (shifts.status === "supported" && shifts.score > 0.01) {
      findings.push("unexpected-shift");
    }
    return { before, after, shifts, findings };
  };
}

const fixture = `<!doctype html>
<style>
  body { margin: 0 }
  #late { width: 500px; height: 120px; background: navy }
  #target, footer { height: 100px; background: teal }
  details div { height: 64px }
</style>
<div id="late" hidden></div>
<main id="target"></main>
<details><summary>More</summary><div></div></details>
<footer></footer>`;

async function measure(width: number, condition: "clean" | "delayed-content") {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width, height: 720 },
      serviceWorkers: "block",
      offline: true,
    });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    await page.setContent(fixture);
    await afterPaint(page);
    const quietUntil = await page.evaluate(() => performance.now() + 500);
    await page.waitForFunction((time) => performance.now() > time, quietUntil);
    const finish = await observeLayout(page);
    if (condition === "delayed-content") {
      await page
        .locator("#late")
        .evaluate((node) => node.removeAttribute("hidden"));
    }
    await afterPaint(page);
    await page.locator("summary").click();
    return { condition, ...(await finish()) };
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const measurements = [];
  for (const width of [390, 1280]) {
    measurements.push(await measure(width, "clean"));
    measurements.push(await measure(width, "delayed-content"));
  }
  const fixtureRevision = createHash("sha256").update(fixture).digest("hex");
  console.log(JSON.stringify({ version: 1, fixtureRevision, measurements }));
}
