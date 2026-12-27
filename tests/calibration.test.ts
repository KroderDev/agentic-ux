import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const hits = [
  "layout/390x720/delayed-content/horizontal-overflow",
  "layout/390x720/delayed-content/unexpected-shift",
  "layout/1280x720/delayed-content/unexpected-shift",
  "keyboard/390x720/defect/quantity/control-name",
  "keyboard/390x720/defect/target/keyboard-target",
  "keyboard/1280x720/defect/quantity/control-name",
  "keyboard/1280x720/defect/target/keyboard-target",
  "cancel-order/wrong-order/target-order-canceled",
  "cancel-order/wrong-order/other-order-unchanged",
  "recover-cart-quantity/quantity-drops-other-line/other-line-unchanged",
];
const score = {
  version: 1,
  precision: [10, 10],
  recall: [10, 10],
  falsePositiveRate: [0, 20],
  coverage: [30, 30],
  hits,
  unexpected: [],
  misses: [],
  gaps: [],
};
const first = { batch: 1, score };
const negative = "layout/390x720/clean/horizontal-overflow";
const mixed = {
  batch: 2,
  score: {
    ...score,
    hits: hits.slice(2),
    misses: [hits[1]],
    unexpected: [negative],
    gaps: [hits[0], "layout/1280x720/clean/unexpected-shift"],
    precision: [8, 9],
    recall: [8, 10],
    falsePositiveRate: [1, 19],
    coverage: [28, 30],
  },
};

test("pools slots and compares only jointly observed decisions across all batches", () => {
  const result = report(first, mixed, { ...first, batch: 3 });
  assert.deepEqual(result.precision, [28, 29]);
  assert.deepEqual(result.recall, [28, 30]);
  assert.deepEqual(result.falsePositiveRate, [1, 59]);
  assert.deepEqual(result.coverage, [88, 90]);
  assert.equal(result.positiveGaps, 1);
  assert.equal(result.negativeGaps, 1);
  assert.deepEqual(result.repeatability, [26, 28]);
});

function run(...inputs: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "private-"));
  try {
    const paths = inputs.map((input, i) => {
      const path = join(dir, `${i}.json`);
      writeFileSync(
        path,
        typeof input === "string" ? input : JSON.stringify(input),
      );
      return path;
    });
    return spawnSync(process.execPath, ["src/calibration.ts", ...paths], {
      encoding: "utf8",
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

function report(...inputs: unknown[]) {
  const result = run(...inputs);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

function reject(...inputs: unknown[]) {
  const result = run(...inputs);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "Invalid calibration input.\n");
  assert.equal(result.stdout, "");
}

test("requires complete known costs and divides cents by verified hits alone", () => {
  const known = { ...first, usdCents: 0 };
  const partial = report(known, mixed);
  assert.deepEqual(partial.costCoverage, [1, 2]);
  assert.equal(partial.usdCentsPerVerifiedFinding, null);
  const complete = report(known, { ...mixed, usdCents: 45 });
  assert.deepEqual(complete.usdCentsPerVerifiedFinding, [45, 18]);
  for (const usdCents of [null, "0", -1, 0.1, Number.MAX_SAFE_INTEGER]) {
    reject({ ...first, usdCents });
  }
});

test("zero detections leave precision and cost per hit undefined", () => {
  const result = report({
    batch: 1,
    usdCents: 50,
    score: {
      ...score,
      hits: [],
      misses: hits,
      precision: [0, 0],
      recall: [0, 10],
    },
  });
  assert.deepEqual(result.precision, [0, 0]);
  assert.deepEqual(result.recall, [0, 10]);
  assert.deepEqual(result.usdCentsPerVerifiedFinding, [50, 0]);
});

test("counts exact paired choices once per batch slot including insufficient", () => {
  const pair = [negative, "clean", "clean"];
  const result = report(
    { ...first, reviews: [pair, [hits[1], "problem", "insufficient"]] },
    { ...mixed, reviews: [pair, [hits[0], "insufficient", "insufficient"]] },
  );
  assert.deepEqual(result.reviewerAgreement, [3, 4]);
  assert.deepEqual(result.reviewCoverage, [4, 60]);
  assert.deepEqual(result.recall, [18, 20]);
  for (const reviews of [
    null,
    [pair, pair],
    [[negative, "clean"]],
    [[negative, "clean", "private"]],
    [["unknown", "problem", "clean"]],
    Array(31).fill(pair),
  ]) {
    reject({ ...first, reviews });
  }
});

test("compares observed detections with decisive human consensus only", () => {
  const result = report({
    ...mixed,
    reviews: [
      [hits[0], "problem", "problem"],
      [hits[1], "clean", "clean"],
      [hits[2], "problem", "problem"],
      [hits[3], "clean", "problem"],
      [hits[4], "insufficient", "insufficient"],
      [negative, "clean", "clean"],
    ],
  });
  assert.deepEqual(result.reviewerAgreement, [5, 6]);
  assert.deepEqual(result.humanAgreement, [2, 3]);
});

test("accepts one to 32 distinct bounded batch files only", () => {
  reject(first, first);
  reject();
  reject({ score });
  reject({ ...first, batch: 0 });
  reject({ ...first, secret: "private" });
  reject('{"batch":1,' + JSON.stringify(first).slice(1));
  reject("private");
  reject(JSON.stringify(first) + " ".repeat(16384));
  const inputs = Array.from({ length: 32 }, (_, i) => ({
    batch: i + 1,
    score,
  }));
  assert.deepEqual(report(...inputs).repeatability, [30, 30]);
  reject(...inputs, { batch: 33, score });
});

test("rejects invalid, conflicting and duplicate score claims without leaking inputs", () => {
  for (const change of [
    { version: 2 },
    { hits: [hits[0], ...hits.slice(0, 9)] },
    { hits: [negative, ...hits.slice(1)] },
    { hits: ["private", ...hits.slice(1)] },
    { hits: {} },
    { gaps: [hits[0]] },
    { unexpected: [hits[0]] },
    { misses: [negative] },
    { precision: [10, 11] },
    { recall: [10, 9] },
    { falsePositiveRate: [0, 19] },
    { coverage: [29, 30] },
    { text: "private" },
  ]) {
    reject({ batch: 1, score: { ...score, ...change } });
  }
  reject({ ...mixed, score: { ...mixed.score, misses: [] } });
});

test("one score gives counts without slot identifiers or invented measurements", () => {
  assert.deepEqual(report(first), {
    version: 1,
    benchmark: 1,
    modelFindings: "advisory",
    batches: 1,
    precision: [10, 10],
    recall: [10, 10],
    falsePositiveRate: [0, 20],
    coverage: [30, 30],
    positiveGaps: 0,
    negativeGaps: 0,
    repeatability: [0, 0],
    reviewerAgreement: [0, 0],
    humanAgreement: [0, 0],
    reviewCoverage: [0, 30],
    costCoverage: [0, 1],
    usdCentsPerVerifiedFinding: null,
  });
});
