import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { localSlots } from "../src/llama.ts";
import { runTester } from "../src/tester.ts";

const settings = {
  PILOT_ORIGIN: "http://127.0.0.1:8000",
  PILOT_MODEL: "test-model",
  PILOT_REVISION: "a".repeat(40),
  PILOT_BASELINE: "0",
  PILOT_COMPARISON: "0.6",
};

test("local instruction opt-in changes only the system message and slot identity on both APIs", async () => {
  const requests: {
    path: string | undefined;
    body: Record<string, unknown>;
  }[] = [];
  const message = { role: "assistant", content: '{"action":"blocked"}' };
  await using server = createServer(async (req, res) => {
    requests.push({ path: req.url, body: JSON.parse(await text(req)) });
    res.end(
      JSON.stringify(
        req.url === "/api/chat"
          ? {
              message,
              done: true,
              done_reason: "stop",
              prompt_eval_count: 100,
              eval_count: 8,
            }
          : {
              choices: [{ message, finish_reason: "stop" }],
              usage: {
                prompt_tokens: 100,
                completion_tokens: 8,
                total_tokens: 108,
              },
            },
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const env = { ...settings, PILOT_ORIGIN: `http://127.0.0.1:${address.port}` };
  const legacy =
    "Act as the shopper described in the JSON data. Choose one action. State: target = UX-1042, other = UX-1043, blocker = unavailable view. Actions: cancel-target (press Cancel on a pending target), reload (refresh page), blocked (cannot proceed), finish (done).";
  let revised: string | undefined;
  for (const mode of ["llama", "ollama"] as const) {
    for (const state of ["Pending", "Cancelled"]) {
      const results = [];
      for (const version of [undefined, "v1", "v2"]) {
        const slots = localSlots({ ...env, PILOT_INSTRUCTIONS: version }, mode);
        assert.equal(
          slots.baseline.configuration,
          `${mode}-${version ?? "v1"}-t0`,
        );
        assert.equal(
          slots.comparison.configuration,
          `${mode}-${version ?? "v1"}-t0.6`,
        );
        const report = await runTester(
          {
            read: async () =>
              `UX-1042\tCanvas tote bag — natural\t${state}\n${state === "Pending" ? "Cancel order UX-1042\n" : ""}UX-1043\tCanvas tote bag — sand\tPending\nCancel order UX-1043`,
            click: async () => assert.fail(),
            reload: async () => assert.fail(),
          },
          {
            objective: "Cancel the order for the natural tote",
            startingPoint: "Shop",
            persona: {
              experience: "New",
              expectations: "Fast",
              behavior: "Browse",
            },
          },
          slots.comparison.provider(),
          { maxTokens: 8000, maxSteps: 20, timeoutMs: 2000 },
        );
        assert.equal(report.stop, "blocked");
        assert.deepEqual(report.usage, { input: 100, output: 8 });
        assert.equal(requests.length, 1);
        const { path, body } = requests.pop()!;
        assert.equal(
          path,
          mode === "llama" ? "/v1/chat/completions" : "/api/chat",
        );
        const { messages, ...options } = body;
        const [system, user] = messages as { role: string; content: string }[];
        assert.ok(Buffer.byteLength(system.content, "utf8") <= 544);
        if (version === "v2") {
          assert.match(
            system.content,
            /current visible state and the objective/,
          );
          assert.match(
            system.content,
            /pending means not yet cancelled; cancelled means already cancelled/,
          );
          assert.match(
            system.content,
            /target is UX-1042; other is a separate order/,
          );
          assert.match(
            system.content,
            /finish if the goal is already met, even if a previous control is gone/,
          );
          assert.match(
            system.content,
            /blocked only if the goal is unmet and you cannot proceed/,
          );
          revised ??= system.content;
          assert.equal(system.content, revised);
        } else {
          assert.equal(system.content, legacy);
        }
        results.push({ role: system.role, user, options });
      }
      assert.deepEqual(results, [results[0], results[0], results[0]]);
    }
    for (const value of ["", "v3", "V2", "v2 "])
      assert.throws(
        () => localSlots({ ...env, PILOT_INSTRUCTIONS: value }, mode),
        /Invalid local settings/,
      );
  }
});

test("both temperatures and an explicit local origin are required", () => {
  for (const key of Object.keys(settings))
    assert.throws(() => localSlots({ ...settings, [key]: undefined }));
  for (const PILOT_ORIGIN of [
    "http://127.0.0.1",
    "http://127.0.0.1:65536",
    "https://127.0.0.1:123",
    "http://127.0.0.1:123/",
    "http://user@127.0.0.1:123",
    "http://localhost:123",
  ])
    assert.throws(() => localSlots({ ...settings, PILOT_ORIGIN }));
  for (const PILOT_COMPARISON of ["0", "NaN", "2.5", "-1", " "])
    assert.throws(() => localSlots({ ...settings, PILOT_COMPARISON }));
  assert.equal(localSlots(settings).comparison.temperature, 0.6);
});

test("Ollama requires a local alias without tags or cloud routing", () => {
  for (const PILOT_MODEL of ["m:latest", "m:cloud", "m-CLOUD", "cloud", "a/b"])
    assert.throws(() => localSlots({ ...settings, PILOT_MODEL }, "ollama"));
  assert.throws(() =>
    localSlots({ ...settings, PILOT_ORIGIN: "http://localhost:123" }, "ollama"),
  );
  assert.equal(
    localSlots(settings, "ollama").baseline.configuration,
    "ollama-v1-t0",
  );
});

test("Ollama rejects incomplete, unsafe or over-budget decisions without retry", async () => {
  const message = { role: "assistant", content: '{"action":"finish"}' };
  const valid = {
    message,
    done: true,
    done_reason: "stop",
    prompt_eval_count: 100,
    eval_count: 8,
  };
  let reply = "";
  let status = 200;
  let requests = 0;
  await using server = createServer((req, res) => {
    requests++;
    res.writeHead(status, { location: "/redirect" });
    res.end(reply);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const provider = localSlots(
    { ...settings, PILOT_ORIGIN: `http://127.0.0.1:${address.port}` },
    "ollama",
  ).baseline.provider();
  const run = (objective = "Shop") =>
    runTester(
      {
        read: async () => "Sign in required",
        click: async () => assert.fail(),
        reload: async () => assert.fail(),
      },
      {
        objective,
        startingPoint: "Shop",
        persona: {
          experience: "New",
          expectations: "Fast",
          behavior: "Browse",
        },
      },
      provider,
      { maxTokens: 8000, maxSteps: 20, timeoutMs: 2000 },
    );
  assert.equal((await run("x".repeat(5000))).stop, "provider-error");
  assert.equal(requests, 0);
  for (const change of [
    { done: false },
    { done_reason: "length" },
    { done_reason: undefined },
    { message: null },
    { message: { ...message, role: "user" } },
    { message: { ...message, content: "secret" } },
    { message: { ...message, content: '{"action":"cancel-target"}' } },
    { message: { ...message, tool_calls: [{}] } },
    { tool_calls: [{}] },
    { error: "secret" },
  ]) {
    reply = JSON.stringify({ ...valid, ...change });
    const report = await run();
    assert.equal(report.stop, "invalid-response");
    assert.doesNotMatch(JSON.stringify(report), /secret|http:/);
  }
  for (const change of [
    { prompt_eval_count: undefined },
    { prompt_eval_count: 0 },
    { prompt_eval_count: 4096 },
    { eval_count: 1.5 },
    { eval_count: -1 },
    { eval_count: 33 },
  ]) {
    reply = JSON.stringify({ ...valid, ...change });
    assert.equal((await run()).stop, "invalid-usage");
  }
  reply = JSON.stringify({ ...valid, secret: "x".repeat(65536) });
  assert.equal((await run()).stop, "provider-error");
  reply = "secret";
  for (status of [200, 307, 503]) {
    const before: number = requests;
    assert.equal((await run()).stop, "provider-error");
    assert.equal(requests, before + 1);
  }
});

test("one stateless constrained POST per decision, with bounded redacted failures", async () => {
  const usage = { prompt_tokens: 100, completion_tokens: 8, total_tokens: 108 };
  const message = { role: "assistant", content: '{"action":"finish"}' };
  const choice = { message, finish_reason: "stop" };
  const valid = { choices: [choice], usage };
  let reply = JSON.stringify(valid);
  let status = 200;
  const requests: string[] = [];
  await using server = createServer(async (req, res) => {
    assert.equal(req.method, "POST");
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(req.headers.authorization, undefined);
    requests.push(await text(req));
    res.writeHead(status, { location: "/redirect" });
    res.end(reply);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const slot = localSlots({
    ...settings,
    PILOT_ORIGIN: `http://127.0.0.1:${address.port}`,
  }).comparison;
  const run = (objective = "Shop", page = "Sign in required") =>
    runTester(
      {
        read: async () => page,
        click: async () => {},
        reload: async () => {},
      },
      {
        objective,
        startingPoint: "Shop",
        persona: {
          experience: "New",
          expectations: "Fast",
          behavior: "Browse",
        },
      },
      slot.provider(),
      { maxTokens: 8000, maxSteps: 20, timeoutMs: 2000 },
    );
  const report = await run();
  assert.equal(report.stop, "finish");
  assert.deepEqual(report.usage, { input: 100, output: 8 });
  const sent = JSON.parse(requests[0]);
  assert.equal(sent.messages.length, 2);
  assert.equal(sent.model, "test-model");
  assert.equal(sent.temperature, 0.6);
  assert.equal(sent.cache_prompt, false);
  assert.equal(sent.max_tokens, 32);
  assert.equal(sent.tools, undefined);
  const actions = (index: number) =>
    JSON.parse(requests[index]).response_format.json_schema.schema.properties
      .action.enum;
  assert.deepEqual(actions(0), ["reload", "blocked", "finish"]);
  assert.equal((await run("x".repeat(5000))).stop, "provider-error");
  assert.equal(requests.length, 1);
  for (const bad of [
    { ...valid, usage: null },
    { ...valid, usage: { ...usage, completion_tokens: 33, total_tokens: 133 } },
    { ...valid, usage: { ...usage, prompt_tokens: -1 } },
    { ...valid, choices: [{ ...choice, finish_reason: "length" }] },
    {
      ...valid,
      choices: [{ ...choice, message: { ...message, content: "secret" } }],
    },
    { ...valid, secret: "x".repeat(70000) },
  ]) {
    reply = JSON.stringify(bad);
    const failed = await run();
    assert.notEqual(failed.stop, "finish");
    assert.doesNotMatch(JSON.stringify(failed), /secret|http:/);
  }
  for (status of [307, 503]) {
    reply = "secret";
    assert.equal((await run()).stop, "provider-error");
  }
  assert.equal(requests.length, 9);
  status = 200;
  reply = JSON.stringify(valid);
  const orders = (status: string) =>
    `UX-1042\tCanvas tote bag — natural\t${status}\n${status === "Pending" ? "Cancel order UX-1042\n" : ""}UX-1043\tCanvas tote bag — sand\tPending\nCancel order UX-1043`;
  await run("Shop", orders("Pending"));
  await run("Shop", orders("Cancelled"));
  assert.deepEqual(actions(9), [
    "cancel-target",
    "reload",
    "blocked",
    "finish",
  ]);
  assert.deepEqual(actions(10), ["reload", "blocked", "finish"]);
});
