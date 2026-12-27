import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
  chromium,
  errors,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "playwright";
import { loadSuite } from "./suite.ts";

const pin = "ff43b02e59dfa604386bb382034b2cd07c2bcd8a";
const manifest = new Map([
  [
    "app.js",
    "9290627e7bdfee646075b232f400a297676ebbcdb7de5dfe315e42d5668fec26",
  ],
  [
    "base.css",
    "5c67ddc771b558bc07b58695c9c4b7f663d2ba813edb4810341799c47ba0822d",
  ],
  [
    "base.js",
    "84090789021f5f8206800503e18adbc38b5fddbfb0a84bfe36e86e683da60c20",
  ],
  [
    "controller.js",
    "96ee4d40995a3fb3d1928eb1d25ab3f66dca64036609bc9f44d9c4f973c205f6",
  ],
  [
    "helpers.js",
    "34db108cf9cc1399c83add4c09bd5e51f9978626e7a486d76b98097c59fcc1c8",
  ],
  [
    "index.css",
    "9744ab180420e503eaa7e0c69c2a9a283ef68d99f9678cbb8167a7476aa2f04a",
  ],
  [
    "index.html",
    "fa135782c7bd9bca4eac3a665759c0698d3829b2f97b99fdc26761ee7084ecd5",
  ],
  [
    "model.js",
    "7f3dd8368e8b1aded3c004a8fe86b7594d43495aec2fa4f0a5b3933f98654ff1",
  ],
  [
    "store.js",
    "0bc9d37949d094d104a5a0050f68a0b20d2a2b536d5c31fac70c95185ff08303",
  ],
  [
    "template.js",
    "bbb8b7acefebb215f23e9d3e1d9e5c3b3197382b5ddf4218e86a83842b3ed447",
  ],
  [
    "view.js",
    "0d731d4ef1f4af7a570f82418fd698f26aba516d52c40dc0ca2a6a47dd81a977",
  ],
]);
const maxAssetBytes = 64 * 1024;

function readAsset(path: string) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxAssetBytes) throw Error();
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    if (offset !== stat.size) throw Error();
    return bytes.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

function loadAssets(root: string) {
  root = resolve(root);
  if (!lstatSync(root).isDirectory()) throw Error();
  const dir = opendirSync(root);
  try {
    const assets = new Map<string, Buffer>();
    for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
      const expected = manifest.get(entry.name);
      if (!expected || !entry.isFile() || assets.has(entry.name)) throw Error();
      const bytes = readAsset(join(root, entry.name));
      if (createHash("sha256").update(bytes).digest("hex") !== expected)
        throw Error();
      assets.set(entry.name, bytes);
    }
    if (assets.size !== manifest.size) throw Error();
    return assets;
  } finally {
    dir.closeSync();
  }
}

const scenario = "complete-task";
const startUrl = "https://todomvc.invalid/index.html";
const titles = { target: "Pack lunch", untouched: "Water plants" } as const;
const actionTimeout = 2000;
const runTimeout = 15000;
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

async function intercept(
  context: BrowserContext,
  assets: ReadonlyMap<string, Buffer>,
) {
  const allowed = new Map(
    [...manifest.keys()].map((name) => [new URL(name, startUrl).href, name]),
  );
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    const name = allowed.get(request.url());
    const body = name && assets.get(name);
    const [resource, contentType] =
      name === "index.html"
        ? ["document", "text/html"]
        : name?.endsWith(".css")
          ? ["stylesheet", "text/css"]
          : ["script", "text/javascript"];
    if (
      !body ||
      request.method() !== "GET" ||
      request.resourceType() !== resource
    ) {
      await route.abort();
      return;
    }
    await route.fulfill({
      body,
      contentType: `${contentType}; charset=utf-8`,
      headers: {
        "cache-control": "no-store",
        "content-security-policy": policy,
        "x-content-type-options": "nosniff",
      },
    });
  });
}

const unknown = {
  list: "unrecognized",
  target: "unrecognized",
  untouched: "unrecognized",
} as const;

async function visible(control: Locator) {
  return (
    (await control.count()) === 1 &&
    (await control.isVisible()) &&
    (await control.evaluate((element) =>
      element.checkVisibility({ opacityProperty: true }),
    ))
  );
}

async function readTask(row: Locator) {
  const label = row.locator("label");
  const box = row.locator('input.toggle[type="checkbox"]');
  if (
    !(await row.evaluate((element) => element.tagName === "LI")) ||
    !(await row.isVisible()) ||
    !(await visible(label)) ||
    (await box.count()) !== 1 ||
    !(await box.isVisible())
  )
    return;
  const indicator = await box.evaluate((element) => {
    if (element.checkVisibility({ opacityProperty: true })) return true;
    const sibling = element.nextElementSibling;
    return (
      sibling?.tagName === "LABEL" &&
      getComputedStyle(sibling).backgroundImage !== "none"
    );
  });
  if (!indicator) return;
  const key = await label.evaluate((element, names) => {
    const text = (element as HTMLLabelElement).innerText.trim();
    if (text === names.target) return "target" as const;
    if (text === names.untouched) return "untouched" as const;
  }, titles);
  if (!key) return;
  return {
    key,
    state: (await box.isChecked()) ? "checked" : "unchecked",
  } as const;
}

async function inspect(page: Page, setup: boolean) {
  const input = page.locator(".todoapp input.new-todo");
  const list = page.locator(".todoapp ul.todo-list");
  if (
    !(await visible(input)) ||
    !(await input.evaluate(
      (element) => (element as HTMLInputElement).type === "text",
    )) ||
    !(await input.isEditable()) ||
    (await list.count()) !== 1
  )
    return unknown;
  const rows = list.locator(":scope > *");
  const count = await rows.count();
  if (count === 0)
    return { list: "empty", target: "missing", untouched: "missing" } as const;
  if (count > 2) return unknown;

  type State = "checked" | "unchecked" | "missing";
  const tasks: Record<keyof typeof titles, State> = {
    target: "missing",
    untouched: "missing",
  };
  let targetFirst = false;
  for (let i = 0; i < count; i++) {
    const task = await readTask(rows.nth(i));
    if (!task || tasks[task.key] !== "missing") return unknown;
    if (i === 0) targetFirst = task.key === "target";
    tasks[task.key] = task.state;
  }
  return {
    list: "present",
    ...tasks,
    ...(setup ? { targetFirst } : {}),
  } as const;
}

type Snapshot = Awaited<ReturnType<typeof inspect>>;
type Stage =
  "initial" | "before-completion" | "after-completion" | "after-refresh";
type Verdict = {
  outcome: "pass" | "fail" | "blocked" | "infrastructure_failure";
  reason: string;
  evidence_gaps: string[];
};

function verdict(
  outcome: Verdict["outcome"],
  reason: string,
  ...evidence_gaps: string[]
): Verdict {
  return { outcome, reason, evidence_gaps };
}

async function perform(
  page: Page,
  record: (stage: Stage, snapshot: Snapshot) => void,
) {
  let stage: Stage = "initial";
  let crashed = false;
  let pageError = false;
  page.on("crash", () => {
    crashed = true;
  });
  page.on("pageerror", () => {
    pageError = true;
  });

  async function observe(next: Stage) {
    stage = next;
    const state = await inspect(page, next === "before-completion");
    record(stage, state);
    return state;
  }

  try {
    const start = await page.goto(startUrl, { waitUntil: "load" });
    if (!start?.ok() || pageError)
      return verdict("blocked", "start-unavailable", "initial");
    const initial = await observe("initial");
    if (initial.list === "unrecognized")
      return verdict(
        "blocked",
        "unrecognized-ui",
        "initial",
        "before-completion",
        "after-completion",
        "after-refresh",
      );
    if (initial.list !== "empty")
      return verdict(
        "blocked",
        "initial-empty-list-not-established",
        "before-completion",
        "after-completion",
        "after-refresh",
      );

    stage = "before-completion";
    const input = page.locator(".todoapp input.new-todo");
    for (const title of Object.values(titles)) {
      await input.fill(title);
      await input.press("Enter");
    }
    const before = await observe(stage);
    if (before.list === "unrecognized" || pageError)
      return verdict(
        "blocked",
        "unrecognized-ui",
        "before-completion",
        "after-completion",
        "after-refresh",
      );
    if (
      before.target !== "unchecked" ||
      before.untouched !== "unchecked" ||
      !before.targetFirst
    )
      return verdict(
        "blocked",
        "setup-not-observed",
        "after-completion",
        "after-refresh",
      );

    stage = "after-completion";
    const label = page
      .locator("label")
      .and(page.getByText(titles.target, { exact: true }));
    await page
      .locator(".todoapp .todo-list > li")
      .filter({ has: label })
      .locator("input.toggle")
      .click();
    const after = await observe(stage);
    if (after.list === "unrecognized" || pageError)
      return verdict(
        "blocked",
        "unrecognized-ui",
        "after-completion",
        "after-refresh",
      );

    stage = "after-refresh";
    const reload = await page.reload({ waitUntil: "load" });
    if (!reload?.ok())
      return verdict("blocked", "refresh-unavailable", "after-refresh");
    const refreshed = await observe(stage);
    if (refreshed.list === "unrecognized" || pageError)
      return verdict("blocked", "unrecognized-ui", "after-refresh");
    if (after.target !== "checked" || after.untouched !== "unchecked")
      return verdict("fail", "completion-not-observed");
    if (refreshed.list === "empty")
      return verdict("fail", "empty-after-refresh");
    if (refreshed.target !== "checked" || refreshed.untouched !== "unchecked")
      return verdict("fail", "state-changed-after-refresh");
    return verdict("pass", "persisted");
  } catch (error) {
    if (crashed || page.isClosed())
      return verdict("infrastructure_failure", "browser-failure", stage);
    if (stage === "initial")
      return verdict("blocked", "start-unavailable", stage);
    if (error instanceof errors.TimeoutError)
      return verdict("blocked", "ui-timeout", stage);
    return verdict("infrastructure_failure", "browser-failure", stage);
  }
}

async function runWidth(
  browser: Browser,
  width: number,
  assets: ReadonlyMap<string, Buffer>,
) {
  const started = performance.now();
  const run_id = randomUUID();
  const viewport = { width, height: 720 };
  const evidence: Record<string, Snapshot> = {};
  const observations: { stage: Stage; evidence_ref: string }[] = [];
  let context: BrowserContext | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  let result: Verdict;
  try {
    context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
      viewport,
      acceptDownloads: false,
    });
    const session = context;
    deadline = setTimeout(() => {
      expired = true;
      void session.close().catch(() => {});
    }, runTimeout);
    context.setDefaultTimeout(actionTimeout);
    await intercept(context, assets);
    result = await perform(await context.newPage(), (stage, snapshot) => {
      const evidence_ref = `${run_id}-${stage}`;
      evidence[evidence_ref] = snapshot;
      observations.push({ stage, evidence_ref });
    });
  } catch {
    result = verdict(
      "infrastructure_failure",
      "browser-failure",
      "run-incomplete",
    );
  } finally {
    clearTimeout(deadline);
    await context?.close().catch(() => {});
  }
  if (expired)
    result = verdict("infrastructure_failure", "run-timeout", "run-incomplete");
  return {
    run_id,
    viewport,
    duration_ms: Math.floor(performance.now() - started),
    ...result,
    observations,
    evidence,
  };
}

export async function runTodoMvc(
  browser: Browser,
  assets: ReadonlyMap<string, Buffer>,
) {
  const runs = [];
  for (const width of [390, 1280])
    runs.push(await runWidth(browser, width, assets));
  return runs;
}

function errorOutput(error: string) {
  process.exitCode = 1;
  return { version: 1, app_pin: pin, error };
}

async function main(args: string[]) {
  if (args.length !== 2)
    return errorOutput("expected-suite-root-and-dist-directory");
  let assets;
  try {
    assets = loadAssets(args[1]);
  } catch {
    return errorOutput("asset-verification-failed");
  }
  let suite_revision;
  try {
    suite_revision = loadSuite(args[0]).caseRevision([scenario]);
  } catch {
    return errorOutput("suite-case-unavailable");
  }
  const browser = await chromium.launch({
    timeout: 10000,
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
  });
  try {
    const runs = await runTodoMvc(browser, assets);
    if (runs.some(({ outcome }) => outcome === "infrastructure_failure"))
      process.exitCode = 1;
    return {
      version: 1,
      app_pin: pin,
      suite_revision,
      scenario_id: scenario,
      persona_id: "scripted",
      model: "scripted",
      runs,
    };
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const output = await main(process.argv.slice(2)).catch(() =>
    errorOutput("browser-failure"),
  );
  console.log(JSON.stringify(output));
}
