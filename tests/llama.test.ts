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
