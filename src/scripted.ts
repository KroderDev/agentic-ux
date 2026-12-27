import { randomUUID } from "node:crypto";
import { mkdir, lstat, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type BrowserUI, createBrowserAdapter } from "./browser.ts";
import { validateResult } from "./contracts.ts";
import { type ShopVariant, startShop } from "./shop.ts";

type Options = {
  shop: Awaited<ReturnType<typeof startShop>>;
  browser: ReturnType<typeof createBrowserAdapter>;
  artifactRoot: string;
  variant?: ShopVariant;
  maxSteps?: number;
  timeoutMs?: number;
};

export function observe(text: string) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.includes("Sign in required"))
    return { blocker: "sign-in-required" } as const;
  if (lines.includes("Unavailable\tCanvas tote bag\tPending"))
    return { blocker: "ambiguous-orders" } as const;
  function status(id: string, item: string) {
    const rows = lines.filter((line) => line.startsWith(`${id}\t`));
    if (rows.length !== 1) return;
    const row = `${id}\tCanvas tote bag — ${item}`;
    if (
      rows[0] === `${row}\tPending` &&
      lines[lines.indexOf(rows[0]) + 1] === `Cancel order ${id}`
    )
      return "pending";
    if (rows[0] === `${row}\tCancelled`) return "cancelled";
  }
  const target = status("UX-1042", "natural");
  const other = status("UX-1043", "sand");
  if (!target || !other) return { blocker: "unrecognized-ui" } as const;
  return { target, other };
}

type Fault = "browser-error" | "time-limit";
type RecordEntry = {
  timestamp: string;
  state: ReturnType<typeof observe> | { blocker: Fault };
};

async function cancel(
  ui: BrowserUI,
  maxSteps: number,
  begin: (action: string) => void,
  guard: () => void,
  finish: (state: RecordEntry["state"]) => void,
) {
  let steps = 0;
  for (const action of ["inspect", "cancel-target", "reload"]) {
    if (steps++ >= maxSteps) return "step-limit";
    guard();
    begin(action);
    if (action === "cancel-target")
      await ui.click("button", "Cancel order UX-1042");
    if (action === "reload") await ui.reload();
    guard();
    const state = observe(await ui.read());
    guard();
    finish(state);
    if (state.blocker) return state.blocker;
    if (action === "inspect" && state.target !== "pending")
      return "target-unavailable";
  }
  return "completed";
}

export async function runScripted({
  shop,
  browser,
  artifactRoot,
  variant = "correct",
  maxSteps = 3,
  timeoutMs = 15000,
}: Options) {
  if (
    !Number.isSafeInteger(maxSteps) ||
    maxSteps < 1 ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2147483647
  )
    throw Error("Invalid budget");
  const run_id = randomUUID();
  const start = performance.now();
  const evidence: Record<string, RecordEntry> = {};
  const observations: ReturnType<typeof validateResult>["observations"] = [];
  let artifactDir: string | undefined;
  let stop: Awaited<ReturnType<typeof cancel>> | Fault;
  const signal = AbortSignal.timeout(timeoutMs);
  const expired = () =>
    signal.aborted || performance.now() - start >= timeoutMs;
  function guard() {
    if (expired()) throw Error("Deadline");
  }
  let pending: string | undefined;
  function begin(action: string) {
    const id = `step-${observations.length + 1}`;
    const evidence_ref = `${run_id}-${id}`;
    observations.push({ run_id, id, action, evidence_ref });
    pending = evidence_ref;
  }
  function finish(state: RecordEntry["state"]) {
    if (pending)
      evidence[pending] = { timestamp: new Date().toISOString(), state };
    pending = undefined;
  }
  try {
    stop = await shop.withSession(variant, (session) =>
      browser({ ...session, timeoutMs, signal }, async (context) => {
        artifactDir = context.artifactDir;
        return cancel(context.ui, maxSteps, begin, guard, finish);
      }),
    );
  } catch {
    stop = expired() ? "time-limit" : "browser-error";
    finish({ blocker: stop });
  }
  artifactDir ??= await mkdtemp(join(artifactRoot, "run-"));
  const result = validateResult({
    version: 1,
    run_id,
    scenario_id: "cancel-order",
    persona_id: "synthetic-customer",
    model: "scripted",
    suite_revision: "reference-shop-v1",
    repetition: 1,
    duration_ms: Math.floor(performance.now() - start),
    observations,
    findings: [],
    outcome:
      stop === "sign-in-required"
        ? "blocked"
        : stop === "browser-error"
          ? "infrastructure_failure"
          : "unverified",
    evidence_gap: stop === "completed" ? "No evaluation" : stop,
  });
  await writeFile(
    join(artifactDir, "run.json"),
    JSON.stringify({ result, stop, evidence }, null, 2),
    { mode: 0o600, flag: "wx" },
  );
  return { artifactDir, run_id, stop };
}

async function main() {
  const variant = process.argv[2] ?? "correct";
  if (
    process.argv.length > 3 ||
    !(
      variant === "correct" ||
      variant === "ambiguous" ||
      variant === "blocked" ||
      variant === "non-persistent" ||
      variant === "wrong-order"
    )
  )
    throw Error("Invalid variant");
  const artifactRoot = ".runs";
  await mkdir(artifactRoot, { recursive: true, mode: 0o700 });
  const root = await lstat(artifactRoot);
  if (!root.isDirectory() || root.mode & 0o077) throw Error("Invalid root");
  const shop = await startShop();
  try {
    const browser = createBrowserAdapter({ origin: shop.origin, artifactRoot });
    const output = await runScripted({ shop, browser, artifactRoot, variant });
    console.log(JSON.stringify(output));
    if (output.stop === "browser-error" || output.stop === "time-limit")
      process.exitCode = 1;
  } finally {
    await shop.close();
  }
}

if (import.meta.main)
  main().catch(() => {
    console.error("Scripted run failed");
    process.exitCode = 1;
  });
