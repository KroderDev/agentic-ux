import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page, type Route } from "playwright";

export interface BrowserUI {
  read(): Promise<string>;
  click(role: "button" | "link", name: string): Promise<void>;
  reload(): Promise<void>;
}

type Field = "Navy quantity" | "Search catalog";
export interface ProbeFields {
  value(name: Field): Promise<string>;
  fill(name: Field, value: string): Promise<void>;
}

interface Options {
  origin: string;
  artifactRoot: string;
  concurrency?: number;
}

interface Run {
  startUrl: string;
  token: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function authorized(value: string, origin: string) {
  const url = URL.parse(value);
  return (
    url &&
    ["http:", "https:"].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    url.origin === origin
  );
}

async function forward(route: Route, origin: string, token: string) {
  const request = route.request();
  if (!authorized(request.url(), origin)) return route.abort();
  const response = await route.fetch({
    headers: { authorization: `Bearer ${token}` },
    maxRedirects: 0,
  });
  if (response.status() >= 300 && response.status() < 400) return route.abort();
  const headers = response.headers();
  if (request.isNavigationRequest()) {
    if (!/^text\/html(?:;|$)/i.test(headers["content-type"]))
      return route.abort();
    const policy =
      "sandbox allow-same-origin allow-scripts allow-forms; worker-src 'none'; frame-src 'none'; object-src 'none'";
    headers["content-security-policy"] = [
      headers["content-security-policy"],
      policy,
    ]
      .filter(Boolean)
      .join(", ");
  }
  await route.fulfill({ response, headers });
}

async function safely<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch {
    throw new Error("Browser action failed");
  }
}

function controls(page: Page, origin: string) {
  function action<T>(perform: () => Promise<T>) {
    return safely(async () => {
      if (!authorized(page.url(), origin)) throw new Error("Unauthorized page");
      const result = await perform();
      if (!authorized(page.url(), origin)) throw new Error("Unauthorized page");
      return result;
    });
  }
  function field(name: Field) {
    if (name !== "Navy quantity" && name !== "Search catalog")
      throw Error("Invalid field");
    return page
      .getByRole("textbox", { name, exact: true })
      .filter({ visible: true });
  }
  const fields = Object.freeze<ProbeFields>({
    value: (name) => action(() => field(name).inputValue()),
    fill: (name, value) =>
      action(() => {
        if (
          typeof value !== "string" ||
          !(name === "Navy quantity" ? /^\d$/ : /^[a-z ]{1,40}$/).test(value)
        )
          throw Error("Invalid entry");
        return field(name).fill(value);
      }),
  });
  const ui = Object.freeze<BrowserUI>({
    read: () => action(() => page.locator("body:visible").innerText()),
    click: (role, name) =>
      action(async () => {
        if (
          (role !== "button" && role !== "link") ||
          typeof name !== "string" ||
          !name.trim()
        )
          throw new Error("Invalid control");
        await page.getByRole(role, { name, exact: true }).click();
        await page.waitForLoadState("domcontentloaded");
      }),
    reload: () =>
      action(async () => {
        await page.reload();
      }),
  });
  return { ui, fields };
}

async function open(
  browser: Browser,
  origin: string,
  startUrl: string,
  token: string,
) {
  const context = await browser.newContext({
    acceptDownloads: false,
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) =>
    forward(route, origin, token).catch(() => route.abort().catch(() => {})),
  );
  await context.routeWebSocket("**/*", (socket) => socket.close());
  const page = await context.newPage();
  await page.goto(startUrl);
  return controls(page, origin);
}

export function createBrowserAdapter({
  origin,
  artifactRoot,
  concurrency = 2,
}: Options) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1)
    throw new Error("Invalid concurrency");
  const active = new Set<string>();
  const target = new URL(origin);
  if (!authorized(origin, target.origin) || target.href !== `${target.origin}/`)
    throw new Error("Unauthorized origin");
  return async function run<T>(
    { startUrl, token, signal, timeoutMs = 180000 }: Run,
    coordinate: (session: {
      ui: BrowserUI;
      fields: ProbeFields;
      artifactDir: string;
    }) => Promise<T>,
  ): Promise<T> {
    if (!authorized(startUrl, target.origin))
      throw new Error("Unauthorized start URL");
    if (active.size >= concurrency)
      throw new Error("Browser capacity exhausted");
    if (
      typeof token !== "string" ||
      !/^[A-Za-z0-9._~+/-]+=*$/.test(token) ||
      active.has(token)
    )
      throw new Error("Invalid or active credential");
    if (signal?.aborted) throw new Error("Run cancelled");
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
      throw new Error("Invalid timeout");
    active.add(token);
    const stopped = Promise.withResolvers<never>();
    const cancel = () => stopped.reject(new Error("Run cancelled"));
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(
      () => stopped.reject(new Error("Run timed out")),
      timeoutMs,
    );
    const launch = safely(() =>
      chromium.launch({
        timeout: timeoutMs,
        args: ["--proxy-server=127.0.0.1:1", "--proxy-bypass-list=<-loopback>"],
      }),
    );
    const session = safely(async () => {
      const controls = await open(await launch, target.origin, startUrl, token);
      const artifactDir = await mkdtemp(join(artifactRoot, "run-"));
      return { ...controls, artifactDir };
    });
    try {
      const ready = await Promise.race([session, stopped.promise]);
      return await Promise.race([coordinate(ready), stopped.promise]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      try {
        await launch.then(
          (browser) => safely(() => browser.close()),
          () => {},
        );
      } finally {
        active.delete(token);
      }
    }
  };
}
