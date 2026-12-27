import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { get, type IncomingMessage } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import {
  chromium,
  errors,
  type ElementHandle,
  type Locator,
  type Page,
  type Route,
} from "playwright";

type Target = {
  role: "heading" | "button" | "link" | "status" | "alert" | "textbox";
  name: string;
};
type Step =
  | { action: "scroll"; pixels: number }
  | { action: "activate"; target: Target; path?: string }
  | { action: "fill"; target: Target; sample: "title" }
  | {
      action: "press";
      target: Target;
      key: "Tab" | "Shift+Tab" | "Enter" | "Space";
    };
type Config = {
  version: 1 | 2;
  path: string;
  before: Target;
  steps: Step[];
  after: Target;
};

function requireInput(ok: boolean) {
  if (!ok) throw new Error("Invalid app input");
}

function target(
  { role, name, ...extra }: Target,
  roles = ["heading", "button", "link", "status", "alert"],
) {
  requireInput(
    !Object.keys(extra).length &&
      roles.includes(role) &&
      typeof name === "string" &&
      name.length <= 120 &&
      name.replace(/[\u200b\u00ad]/gu, "").trim().length > 0 &&
      name.trim() === name &&
      !/\p{Cc}|\p{Cs}/u.test(name),
  );
  return { role, name };
}

function validPath(path: string) {
  return (
    typeof path === "string" &&
    path.length <= 256 &&
    /^\/(?:[\w-][\w.-]*(?:\/[\w-][\w.-]*)*\/?)?$/.test(path)
  );
}

function step(input: Step): Step {
  const { action } = input;
  const size = Object.keys(input).length;
  if (action === "scroll") {
    requireInput(
      size === 2 &&
        Number.isSafeInteger(input.pixels) &&
        input.pixels >= 1 &&
        input.pixels <= 720,
    );
    return input;
  }
  const control = input.target;
  if (action === "fill") {
    requireInput(size === 3 && input.sample === "title");
    target(control, ["textbox"]);
  } else if (action === "press") {
    requireInput(
      size === 3 && ["Tab", "Shift+Tab", "Enter", "Space"].includes(input.key),
    );
    target(control, ["textbox", "button", "link"]);
  } else {
    requireInput(action === "activate");
    target(control, ["button", "link"]);
    requireInput(
      control.role === "link"
        ? size === 3 && validPath(input.path!)
        : size === 2,
    );
  }
  return input;
}

function fields(text: string) {
  return text.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length;
}

function parse(text: string): Config {
  const input = JSON.parse(text);
  const { version, path, before, after, ...actions } = input;
  requireInput(
    fields(text) === fields(JSON.stringify(input)) && validPath(path),
  );
  const observations = { path, before: target(before), after: target(after) };
  if (version === 1) {
    const { activate, ...extra } = actions;
    requireInput(!Object.keys(extra).length);
    return {
      version,
      ...observations,
      steps:
        activate === undefined
          ? []
          : [
              {
                action: "activate",
                target: target(activate, ["button", "link"]),
              },
            ],
    };
  }
  const { steps, ...extra } = actions;
  requireInput(
    version === 2 &&
      !Object.keys(extra).length &&
      Array.isArray(steps) &&
      steps.length >= 1 &&
      steps.length <= 8,
  );
  return { version, ...observations, steps: steps.map(step) };
}

async function load(origins: string[], configPath: string): Promise<Config> {
  try {
    requireInput(new Set(origins).size === origins.length);
    for (const origin of origins) {
      requireInput(typeof origin === "string");
      const port = Number(
        /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(origin)?.[1],
      );
      requireInput(port >= 1024 && port <= 65535);
    }
    requireInput(typeof configPath === "string");
    const file = await open(
      configPath,
      constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      requireInput(stat.isFile() && stat.size > 0 && stat.size <= 4096);
      const buffer = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await file.read(buffer);
      requireInput(bytesRead === stat.size);
      const text = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(buffer.subarray(0, bytesRead));
      return parse(text);
    } finally {
      await file.close();
    }
  } catch {
    throw new Error("Invalid app input");
  }
}

const policy =
  "sandbox allow-same-origin allow-scripts; default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";

async function serve(
  route: Route,
  page: Page,
  origin: string,
  signal: AbortSignal,
  version: 1 | 2,
) {
  const request = route.request();
  const url = new URL(request.url());
  if (
    request.method() !== "GET" ||
    request.frame() !== page.mainFrame() ||
    url.origin !== origin ||
    url.href !== origin + url.pathname ||
    !validPath(url.pathname)
  )
    throw new Error();
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(url, { agent: false, signal }, resolve).on("error", reject);
  });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > 1_048_576) throw new Error();
    chunks.push(chunk);
  }
  const mime = response.headers["content-type"]
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (
    response.statusCode !== 200 ||
    response.headers["content-disposition"] !== undefined ||
    !mime ||
    (request.isNavigationRequest()
      ? mime !== "text/html"
      : ![
          "text/css",
          "text/javascript",
          "application/javascript",
          "application/json",
          "text/plain",
          "image/png",
          "image/jpeg",
          "image/webp",
          "image/svg+xml",
          "font/woff2",
        ].includes(mime))
  )
    throw new Error();
  await route.fulfill({
    contentType: mime.startsWith("text/") ? `${mime}; charset=utf-8` : mime,
    headers: {
      "content-security-policy":
        version === 2
          ? policy.replace("sandbox", "sandbox allow-forms")
          : policy,
      "x-content-type-options": "nosniff",
    },
    body: Buffer.concat(chunks),
  });
}

function locate(page: Page, { role, name }: Target) {
  const match = page.getByRole(role, { name, exact: true });
  return role === "textbox"
    ? match.or(page.getByRole("searchbox", { name, exact: true }))
    : match;
}

type Control = ElementHandle<HTMLElement | SVGElement>;

async function fill(element: Control, control: Locator) {
  if (
    !(await element.isEditable()) ||
    !(await element.evaluate(
      (node) =>
        node instanceof HTMLInputElement &&
        ["text", "search"].includes(node.type),
    ))
  )
    throw new Error();
  await element.focus();
  for (const phase of ["beforeinput", "input"]) {
    await control.evaluate(
      (node, { original, phase }) => {
        if (node !== original || !(node instanceof HTMLInputElement))
          throw new Error();
        const editable = () =>
          node.isConnected &&
          node.matches(":focus") &&
          ["text", "search"].includes(node.type) &&
          !node.readOnly &&
          !node.matches(":disabled");
        if (!editable()) throw new Error();
        const init = { bubbles: true, composed: true, inputType: "insertText" };
        if (phase === "beforeinput") {
          const before = new InputEvent(phase, { ...init, cancelable: true });
          if (!node.dispatchEvent(before) || !editable()) throw new Error();
          return;
        }
        const sample = "Paper Moon";
        node.setRangeText(sample, 0, node.value.length, "end");
        node.dispatchEvent(new InputEvent(phase, { ...init, data: sample }));
        if (!editable() || node.value !== sample) throw new Error();
      },
      { original: element, phase },
    );
  }
}

async function press(page: Page, element: Control, keyName: string) {
  const tab = keyName.endsWith("Tab");
  const key = await element.evaluateHandle(
    (node, code) => {
      if (!node.matches(":focus")) throw new Error();
      const state = { source: node, down: false, up: null as Element | null };
      node.addEventListener(
        "keydown",
        (event) => {
          if (
            event instanceof KeyboardEvent &&
            event.code === code &&
            event.isTrusted &&
            event.composedPath()[0] === node
          )
            state.down = true;
        },
        true,
      );
      document.addEventListener(
        "keyup",
        (event) => {
          const target = event.composedPath()[0];
          if (
            event.code === code &&
            event.isTrusted &&
            state.down &&
            target instanceof Element &&
            target.matches(":focus") &&
            (code === "Tab"
              ? target !== node &&
                target !== document.body &&
                target !== document.documentElement
              : target === node)
          )
            state.up = target;
        },
        true,
      );
      return state;
    },
    tab ? "Tab" : keyName,
  );
  await page.keyboard.press(keyName);
  if (
    !(await key.evaluate(
      ({ source, up }, tab) =>
        source.isConnected &&
        up?.matches(":focus") &&
        (!tab || !source.matches(":focus")),
      tab,
    ))
  )
    throw new Error();
}

async function activate(
  page: Page,
  element: Control,
  control: Locator,
  step: Exclude<Step, { action: "scroll" }>,
  destination?: string,
) {
  const keyboard = step.action === "press";
  const binding = `click_${randomUUID()}`;
  const delivered = Promise.withResolvers<boolean>();
  await page.exposeBinding(binding, ({ frame }) => {
    if (frame === page.mainFrame()) delivered.resolve(true);
  });
  await element.evaluate(
    (node, { key, keyboard, destination }) => {
      if (
        destination &&
        (!(node instanceof HTMLAnchorElement) ||
          node.href !== destination ||
          node.hasAttribute("download") ||
          (node.target && node.target !== "_self"))
      )
        throw new Error();
      if (keyboard && !node.matches(":focus")) throw new Error();
      const notify = Reflect.get(window, key);
      let ready = !keyboard;
      if (keyboard)
        node.addEventListener(
          "keydown",
          (event) => {
            ready =
              event instanceof KeyboardEvent &&
              event.code === "Enter" &&
              event.isTrusted &&
              event.composedPath()[0] === node;
          },
          { capture: true, once: true },
        );
      node.addEventListener(
        "click",
        (event) => {
          if (ready && event.isTrusted && node.isConnected) void notify();
        },
        { capture: true, once: true },
      );
    },
    { key: binding, keyboard, destination },
  );
  if (!keyboard) {
    await element.hover();
    await page.mouse.down();
    if (
      !(await control.evaluate((node, original) => node === original, element))
    )
      throw new Error();
  }
  await Promise.all([
    destination &&
      page.waitForEvent(
        "framenavigated",
        (frame) => frame === page.mainFrame() && frame.url() === destination,
      ),
    keyboard ? page.keyboard.press("Enter") : page.mouse.up(),
  ]);
  await requireReceipt(delivered.promise);
  if (destination && page.url() !== destination) throw new Error();
}

async function requireReceipt(receipt: Promise<boolean>) {
  if (!(await Promise.race([receipt, delay(1500, false, { ref: false })])))
    throw new Error();
}

async function observeForms(page: Page, element?: Control) {
  const key = `submit_${randomUUID()}`;
  const departed = Promise.withResolvers<boolean>();
  await page.exposeBinding(key, ({ frame }, local) => {
    if (frame === page.mainFrame()) departed.resolve(local === true);
  });
  const check = await page.evaluateHandle(
    ({ key, element }) => {
      const events: SubmitEvent[] = [];
      const notify = Reflect.get(window, key);
      const observe = (event: Event) => {
        if (event instanceof SubmitEvent) events.push(event);
      };
      document.addEventListener("submit", observe, true);
      const root = element?.getRootNode();
      if (root instanceof ShadowRoot)
        root.addEventListener("submit", observe, true);
      const local = () => events.every((event) => event.defaultPrevented);
      window.addEventListener("beforeunload", () => void notify(local()), {
        once: true,
      });
      return local;
    },
    { key, element },
  );
  return () =>
    requireReceipt(
      check.evaluate((local) => local()).catch(() => departed.promise),
    );
}

async function perform(
  page: Page,
  step: Step,
  version: 1 | 2,
  destination?: string,
) {
  if (step.action === "scroll") {
    const checkForms = await observeForms(page);
    const start = await page.evaluate(() => scrollY);
    await page.mouse.wheel(0, step.pixels);
    await page.waitForFunction((y) => scrollY > y, start);
    return checkForms();
  }
  const control = locate(page, step.target);
  await control.waitFor();
  const element = await control.elementHandle();
  if (step.action === "activate") await element.waitForElementState("enabled");
  if (!(await element.isEnabled()) || !(await element.isVisible()))
    throw new Error();
  const checkForms =
    version === 2 ? await observeForms(page, element) : undefined;
  if (step.action === "fill") await fill(element, control);
  else if (
    step.action === "press" &&
    !(step.key === "Enter" && step.target.role === "link")
  )
    await press(page, element, step.key);
  else await activate(page, element, control, step, destination);
  await checkForms?.();
}

type Outcome = "pass" | "failure" | "unverified";

export async function checkApp(origin: string, configPath: string) {
  return execute(origin, await load([origin], configPath));
}

export async function prepareComparison(
  baseline: string,
  candidate: string,
  configPath: string,
) {
  const config = await load([baseline, candidate], configPath);
  return async (side: "baseline" | "candidate", width: 390 | 1280) => {
    const capture: Capture = { width };
    const origin = side === "baseline" ? baseline : candidate;
    const result = await execute(origin, config, capture);
    return result.outcome === "pass" ? capture.png : undefined;
  };
}

type Capture = { width: 390 | 1280; png?: Buffer };

async function execute(origin: string, config: Config, capture?: Capture) {
  const evidence = {
    before: false,
    afterChecked: false,
    after: false,
  };
  let completed_steps = 0;
  const result = (outcome: Outcome) =>
    config.version === 1
      ? {
          version: 1 as const,
          outcome,
          evidence: { ...evidence, activated: completed_steps === 1 },
        }
      : {
          version: 2 as const,
          outcome,
          evidence: { ...evidence, completed_steps },
        };
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(8000),
  ]);
  try {
    const browser = await chromium.launch({
      timeout: 5000,
      args: [
        "--proxy-server=127.0.0.1:1",
        "--proxy-bypass-list=<-loopback>",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ],
    });
    const stop = () => void browser.close().catch(() => {});
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      const context = await browser.newContext({
        offline: true,
        viewport: { width: capture?.width ?? 1280, height: 720 },
        deviceScaleFactor: 1,
        serviceWorkers: "block",
        acceptDownloads: false,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(1500);
      let pending = 0;
      let requests = 0;
      let destination: string | undefined;
      await context.routeWebSocket(/.*/, (socket) => socket.close());
      await context.route(/.*/, async (route) => {
        pending++;
        try {
          if (++requests > 32 || pending > 8) throw new Error();
          if (
            destination &&
            route.request().isNavigationRequest() &&
            route.request().url() !== destination
          )
            throw new Error();
          await serve(route, page, origin, signal, config.version);
        } catch {
          controller.abort();
          await route.abort().catch(() => {});
        } finally {
          pending--;
        }
      });
      await page.goto(origin + config.path, { timeout: 3000 });
      await locate(page, config.before).waitFor();
      evidence.before = true;
      for (const step of config.steps) {
        destination =
          step.action === "activate" && step.path
            ? origin + step.path
            : undefined;
        await perform(page, step, config.version, destination);
        signal.throwIfAborted();
        completed_steps++;
      }
      const after = locate(page, config.after);
      try {
        await after.waitFor();
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error;
      }
      const visible = await after.isVisible();
      if (
        !(await page.locator("body").isVisible()) ||
        (destination && page.url() !== destination) ||
        !page.url().startsWith(origin + "/") ||
        pending
      )
        throw new Error();
      signal.throwIfAborted();
      if (capture && visible) {
        page.on("framenavigated", () => controller.abort());
        capture.png = await page.screenshot();
        if (!(await after.isVisible()) || pending) throw new Error();
        signal.throwIfAborted();
      }
      evidence.afterChecked = true;
      evidence.after = visible;
      return result(visible ? "pass" : "failure");
    } finally {
      signal.removeEventListener("abort", stop);
      controller.abort();
      await browser.close();
    }
  } catch {
    return result("unverified");
  }
}

if (import.meta.main) {
  try {
    requireInput(process.argv.length === 4);
    const result = await checkApp(process.argv[2], process.argv[3]);
    console.log(JSON.stringify(result));
    if (result.outcome !== "pass") process.exitCode = 1;
  } catch {
    console.error("Invalid app input");
    process.exitCode = 2;
  }
}
