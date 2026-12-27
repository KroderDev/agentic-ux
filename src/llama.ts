import type { Provider } from "./tester.ts";

const instruction =
  "Act as the shopper described in the JSON data. Choose one action. State: target = UX-1042, other = UX-1043, blocker = unavailable view. Actions: cancel-target (press Cancel on a pending target), reload (refresh page), blocked (cannot proceed), finish (done).";
const actionSchema = (pending: boolean) => ({
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: pending
        ? ["cancel-target", "reload", "blocked", "finish"]
        : ["reload", "blocked", "finish"],
    },
  },
  required: ["action"],
  additionalProperties: false,
});

async function read(response: Response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error();
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 65536) throw Error();
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder("utf8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
}

function provider(
  origin: string,
  model: string,
  temperature: number,
): Provider {
  return async (input, signal, cap) => {
    const content = JSON.stringify(input);
    const reserve = Buffer.byteLength(content) + 768;
    const max_tokens = Math.min(cap, 32);
    if (reserve + max_tokens > 4096) throw Error("Context limit");
    try {
      const response = await fetch(`${origin}/v1/chat/completions`, {
        method: "POST",
        redirect: "error",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens,
          cache_prompt: false,
          stream: false,
          messages: [
            { role: "system", content: instruction },
            { role: "user", content },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "decision",
              strict: true,
              schema: actionSchema(input.state.target === "pending"),
            },
          },
        }),
      });
      const { usage, choices } = await read(response);
      const { prompt_tokens, completion_tokens, total_tokens } = usage;
      if (
        !Number.isSafeInteger(prompt_tokens) ||
        prompt_tokens < 1 ||
        prompt_tokens > reserve ||
        !Number.isSafeInteger(completion_tokens) ||
        completion_tokens < 1 ||
        completion_tokens > max_tokens ||
        total_tokens !== prompt_tokens + completion_tokens
      )
        return { decision: null, usage: null };
      let decision: unknown = null;
      if (
        Array.isArray(choices) &&
        choices.length === 1 &&
        choices[0]?.finish_reason === "stop"
      ) {
        const message = choices[0].message;
        if (
          message?.role === "assistant" &&
          !message.tool_calls &&
          typeof message.content === "string"
        ) {
          try {
            decision = JSON.parse(message.content);
          } catch {}
        }
      }
      return {
        decision,
        usage: { input: prompt_tokens, output: completion_tokens },
      };
    } catch {
      throw Error("Local provider failed");
    }
  };
}

export function localSlots(env: NodeJS.ProcessEnv) {
  const origin = env.PILOT_ORIGIN;
  const model = env.PILOT_MODEL;
  const revision = env.PILOT_REVISION;
  const port = origin?.match(/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/)?.[1];
  if (
    !origin ||
    !port ||
    Number(port) > 65535 ||
    !model ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(model) ||
    !revision ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)
  )
    throw Error("Invalid local settings");
  function temperature(value?: string) {
    if (!value || !/^\d(?:\.\d{1,3})?$/.test(value) || Number(value) > 2)
      throw Error("Invalid temperature");
    return Number(value);
  }
  const baseline = temperature(env.PILOT_BASELINE);
  const comparison = temperature(env.PILOT_COMPARISON);
  if (baseline === comparison) throw Error("Identical slots");
  const slot = (temperature: number) => ({
    revision,
    temperature,
    configuration: `llama-v1-t${temperature}`,
    provider: () => provider(origin, model, temperature),
  });
  return { baseline: slot(baseline), comparison: slot(comparison) };
}
