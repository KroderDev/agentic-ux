import type { BrowserUI } from "./browser.ts";
import { observe } from "./scripted.ts";
import type { loadSuite } from "./suite.ts";

type Brief = ReturnType<ReturnType<typeof loadSuite>["brief"]>;
type State = ReturnType<typeof observe>;
type Step = { action: "cancel-target" | "reload"; state: State | null };
type Budget = { maxSteps: number; maxTokens: number; timeoutMs: number };
export const maxDecisionTokens = 256;
export type Provider = (
  input: Brief & { state: State; history: Step[] },
  signal: AbortSignal,
  maxOutputTokens: number,
) => Promise<unknown>;

function exact(
  value: unknown,
  ...keys: string[]
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export async function runTester(
  ui: BrowserUI,
  { objective, startingPoint, persona }: Brief,
  provider: Provider,
  { maxSteps, maxTokens, timeoutMs }: Budget,
) {
  if (
    !positive(maxSteps) ||
    !positive(maxTokens) ||
    !positive(timeoutMs) ||
    timeoutMs > 2147483647
  )
    throw Error("Invalid budget");
  const { experience, expectations, behavior } = persona;
  const brief = {
    objective,
    startingPoint,
    persona: { experience, expectations, behavior },
  };
  const deadline = performance.now() + timeoutMs;
  const controller = new AbortController();
  const signal = controller.signal;
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    timeout.reject();
    controller.abort();
  }, timeoutMs);
  const expired = () => signal.aborted || performance.now() >= deadline;
  async function bounded<T>(operation: () => Promise<T>) {
    if (expired()) throw Error();
    const value = await Promise.race([operation(), timeout.promise]);
    if (expired()) throw Error();
    return value;
  }
  let initial: State | undefined;
  const steps: Step[] = [];
  const usage = { input: 0, output: 0 };
  const report = (stop: string) => ({ initial, steps, stop, usage });
  let fault = "browser-error";
  try {
    initial = observe(await bounded(() => ui.read()));
    let state = initial;
    while (steps.length < maxSteps) {
      const request = structuredClone({
        ...brief,
        state,
        history: steps.slice(-4),
      });
      const remaining = maxTokens - usage.input - usage.output;
      const cap = Math.min(
        maxDecisionTokens,
        remaining - Buffer.byteLength(JSON.stringify(request)),
      );
      if (cap < 1) return report("token-limit");
      fault = "provider-error";
      const response = await bounded(() => provider(request, signal, cap));
      if (!exact(response, "usage", "decision"))
        return report("invalid-response");
      if (!exact(response.usage, "input", "output"))
        return report("invalid-usage");
      const { input, output } = response.usage;
      if (
        !positive(input) ||
        !positive(output) ||
        !Number.isSafeInteger(usage.input + input) ||
        !Number.isSafeInteger(usage.output + output)
      )
        return report("invalid-usage");
      usage.input += input;
      usage.output += output;
      if (output > cap || input > remaining - output)
        return report("token-limit");
      const decision = response.decision;
      if (!exact(decision, "action")) return report("invalid-response");
      const action = decision.action;
      if (action === "finish" || action === "blocked") return report(action);
      fault = "browser-error";
      if (action === "cancel-target" && state.target === "pending")
        await bounded(() => ui.click("button", "Cancel order UX-1042"));
      else if (action === "reload") await bounded(() => ui.reload());
      else return report("invalid-response");
      const step: Step = { action, state: null };
      steps.push(step);
      state = observe(await bounded(() => ui.read()));
      step.state = state;
    }
    return report("step-limit");
  } catch {
    return report(expired() ? "time-limit" : fault);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
