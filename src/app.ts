import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { get, type IncomingMessage } from "node:http";
import { chromium, errors, type Page, type Route } from "playwright";

type Target = {
  role: "heading" | "button" | "link" | "status" | "alert";
  name: string;
};
type Config = {
  path: string;
  before: Target;
  activate?: Target;
  after: Target;
};

function requireInput(ok: boolean) {
  if (!ok) throw new Error("Invalid app input");
}

function target({ role, name, ...extra }: Target, action = false) {
  const roles = action
    ? ["button", "link"]
    : ["heading", "button", "link", "status", "alert"];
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

async function load(origin: string, configPath: string): Promise<Config> {
  try {
    const port = Number(
      /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(origin)?.[1],
    );
    requireInput(
      typeof origin === "string" &&
        port >= 1024 &&
        port <= 65535 &&
        typeof configPath === "string",
    );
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
      const { version, path, before, activate, after, ...extra } =
        JSON.parse(text);
      const fields =
        text.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length - 1;
      requireInput(
        fields === (activate === undefined ? 8 : 11) &&
          version === 1 &&
          validPath(path) &&
          !Object.keys(extra).length,
      );
      return {
        path,
        before: target(before),
        activate: activate === undefined ? undefined : target(activate, true),
        after: target(after),
      };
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
      "content-security-policy": policy,
      "x-content-type-options": "nosniff",
    },
    body: Buffer.concat(chunks),
  });
}

type Outcome = "pass" | "failure" | "unverified";

export async function checkApp(origin: string, configPath: string) {
  const config = await load(origin, configPath);
  const evidence = {
    before: false,
    activated: false,
    afterChecked: false,
    after: false,
  };
  const result = (outcome: Outcome) => ({
    version: 1 as const,
    outcome,
    evidence: { ...evidence },
  });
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
        viewport: { width: 1280, height: 720 },
        serviceWorkers: "block",
        acceptDownloads: false,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(1500);
      let pending = 0;
      let requests = 0;
      await context.routeWebSocket(/.*/, (socket) => socket.close());
      await context.route(/.*/, async (route) => {
        pending++;
        try {
          if (++requests > 32 || pending > 8) throw new Error();
          await serve(route, page, origin, signal);
        } catch {
          controller.abort();
          await route.abort().catch(() => {});
        } finally {
          pending--;
        }
      });
      const locate = ({ role, name }: Target) =>
        page.getByRole(role, { name, exact: true });
      await page.goto(origin + config.path, { timeout: 3000 });
      await locate(config.before).waitFor();
      evidence.before = true;
      if (config.activate) {
        const control = locate(config.activate);
        const binding = `click_${randomUUID()}`;
        let delivered = false;
        await page.exposeBinding(binding, ({ frame }) => {
          if (frame === page.mainFrame()) delivered = true;
        });
        await control.evaluate((element, key) => {
          const notify = Reflect.get(window, key);
          element.addEventListener(
            "click",
            (event) => {
              if (event.isTrusted) void notify();
            },
            { capture: true, once: true },
          );
        }, binding);
        await control.click();
        if (!delivered) throw new Error();
        evidence.activated = true;
      }
      const after = locate(config.after);
      try {
        await after.waitFor();
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error;
      }
      const visible = await after.isVisible();
      if (
        !(await page.locator("body").isVisible()) ||
        !page.url().startsWith(origin + "/") ||
        pending
      )
        throw new Error();
      signal.throwIfAborted();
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
