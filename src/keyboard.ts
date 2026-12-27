import type { Page } from "playwright";

const viewports = [
  { width: 390, height: 720 },
  { width: 1280, height: 720 },
];
const variants = ["clean", "defect"] as const;
const controls = { target: "button", quantity: "textbox" } as const;
const targetName = "Review order";
const tabBudget = 4;
type Outcome = "pass" | "violation" | "inconclusive" | "unavailable";
type Focus = "entry" | "target" | "quantity" | "document" | "other";
type NavigationKey = "Tab" | "Shift+Tab";
type Step = { key: NavigationKey; focus: Focus };
type Mode = "--names-only" | "--keyboard-only" | undefined;

function fixture(variant: (typeof variants)[number]) {
  return `<!doctype html>
    <html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Keyboard fixture</title></head><body>
    <p>withheld-fixture-text-8c91</p>
    <button id="entry" type="button">Start review</button>
    <button id="withheld-control-id-823a" type="button">withheld-fixture-text-8c91</button>
    <button id="target" type="button" aria-pressed="false" ${variant === "defect" ? 'tabindex="-1"' : ""}>${targetName}</button>
    ${variant === "clean" ? '<label for="quantity">Synthetic order quantity</label>' : ""}
    <input id="quantity" type="text">
    <script>
      const target = document.getElementById("target");
      target.addEventListener("click", (event) => {
        if (event.isTrusted && event.detail === 0) target.setAttribute("aria-pressed", "true");
      });
      ${
        variant === "defect"
          ? `document.getElementById("entry").addEventListener("keydown", (event) => {
        if (event.key === "Tab") event.preventDefault();
      });`
          : ""
      }
    </script>
    </body></html>`;
}

function nameResult(
  control: keyof typeof controls,
  outcome: Outcome,
  observation: string,
) {
  return { rule_id: "control-name", control, outcome, observation };
}

function keyboardResult(
  outcome: Outcome,
  observation: string,
  focus_order: Step[] = [],
) {
  return {
    rule_id: "keyboard-target",
    control: "target",
    outcome,
    observation,
    focus_order,
  };
}

async function readFocus(page: Page): Promise<Focus> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (active === document.body || active === null) return "document";
    const known = ["entry", "target", "quantity"] as const;
    return (
      known.find((id) => document.getElementById(id) === active) ?? "other"
    );
  });
}

export async function observeKeyboard(page: Page) {
  const trace: Step[] = [];
  try {
    const target = page
      .locator("#target")
      .and(page.getByRole("button", { name: targetName, exact: true }));
    if (
      !(await target.isVisible()) ||
      !(await target.isEnabled()) ||
      (await target.getAttribute("aria-pressed")) !== "false" ||
      (await readFocus(page)) !== "document"
    )
      return keyboardResult("inconclusive", "precondition-not-observed");

    for (let i = 0; i < tabBudget * 2; i++) {
      const key = i < tabBudget ? "Tab" : "Shift+Tab";
      await page.keyboard.press(key);
      const focus = await readFocus(page);
      trace.push({ key, focus });
      if (focus !== "target") continue;
      await page.keyboard.press("Enter");
      return (await target.getAttribute("aria-pressed")) === "true"
        ? keyboardResult("pass", "activated", trace)
        : keyboardResult("inconclusive", "activation-not-observed", trace);
    }
    return trace.every(({ focus }) => focus === "entry")
      ? keyboardResult("violation", "focus-barrier", trace)
      : keyboardResult("inconclusive", "target-not-reached", trace);
  } catch {
    return keyboardResult("inconclusive", "observation-failed", trace);
  }
}

async function observeName(page: Page, control: keyof typeof controls) {
  const element = page.locator(`#${control}`);
  const role = controls[control];
  try {
    if ((await element.and(page.getByRole(role)).count()) !== 1)
      return nameResult(control, "inconclusive", "control-not-observed");
    const unnamed = page.getByRole(role, { name: "", exact: true });
    return (await element.and(unnamed).count()) === 1
      ? nameResult(control, "violation", "name-empty")
      : nameResult(control, "pass", "name-present");
  } catch {
    return nameResult(control, "inconclusive", "observation-failed");
  }
}

async function withFixture<T>(
  html: string,
  viewport: (typeof viewports)[number],
  observe: (page: Page) => Promise<T>,
): Promise<T> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ timeout: 5_000 });
  try {
    const context = await browser.newContext({
      viewport,
      offline: true,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(5_000);
    await page.setContent(html, { timeout: 5_000 });
    return await observe(page);
  } finally {
    await browser.close();
  }
}

const namedControls = ["target", "quantity"] as const;
function unavailableNames(reason: string) {
  return namedControls.map((control) =>
    nameResult(control, "unavailable", reason),
  );
}

async function observeCase(
  variant: (typeof variants)[number],
  viewport: (typeof viewports)[number],
  mode: Mode,
) {
  const metadata = { variant, viewport };
  try {
    return await withFixture(fixture(variant), viewport, async (page) => {
      const names = [];
      if (mode === "--keyboard-only")
        names.push(...unavailableNames("not-requested"));
      else
        for (const control of namedControls)
          names.push(await observeName(page, control));
      const keyboard =
        mode === "--names-only"
          ? keyboardResult("unavailable", "not-requested")
          : await observeKeyboard(page);
      return { ...metadata, names, keyboard };
    });
  } catch {
    return {
      ...metadata,
      names: unavailableNames(
        mode === "--keyboard-only" ? "not-requested" : "browser-unavailable",
      ),
      keyboard: keyboardResult(
        "unavailable",
        mode === "--names-only" ? "not-requested" : "browser-unavailable",
      ),
    };
  }
}

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    (mode !== undefined &&
      mode !== "--names-only" &&
      mode !== "--keyboard-only")
  ) {
    console.error("Expected --names-only or --keyboard-only");
    process.exitCode = 2;
    return;
  }
  const cases = [];
  for (const viewport of viewports)
    for (const variant of variants)
      cases.push(await observeCase(variant, viewport, mode));
  console.log(
    JSON.stringify({
      version: 1,
      fixture_revision: "keyboard-fixtures-v1",
      cases,
    }),
  );
}

if (import.meta.main) await main();
