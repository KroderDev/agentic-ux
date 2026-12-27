import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { deepStrictEqual, ok } from "node:assert/strict";

const slots = new Map<string, boolean>();

function condition(prefix: string, rules: string[], positive: string[] = []) {
  for (const rule of rules) {
    slots.set(`${prefix}/${rule}`, positive.includes(rule));
  }
}

const layout = ["horizontal-overflow", "unexpected-shift"];
const keyboard = [
  "target/control-name",
  "quantity/control-name",
  "target/keyboard-target",
];
for (const width of [390, 1280]) {
  condition(`layout/${width}x720/clean`, layout);
  condition(
    `layout/${width}x720/delayed-content`,
    layout,
    width === 390 ? layout : ["unexpected-shift"],
  );
  condition(`keyboard/${width}x720/clean`, keyboard);
  condition(`keyboard/${width}x720/defect`, keyboard, keyboard.slice(1));
}
const order = ["target-order-canceled", "other-order-unchanged"];
condition("cancel-order/correct", order);
condition("cancel-order/wrong-order", order, order);
const quantity = [
  "invalid-quantity-rejected",
  "corrected-quantity-saved",
  "other-line-unchanged",
];
condition("recover-cart-quantity/quantity-clean", quantity);
condition("recover-cart-quantity/quantity-drops-other-line", quantity, [
  "other-line-unchanged",
]);

function validate(score: Record<string, unknown>) {
  ok(score.version === 1 && Object.keys(score).length === 9);
  const seen = new Set<string>();
  function claims(items: unknown, positive?: boolean): string[] {
    ok(Array.isArray(items) && items.length <= 30);
    for (const id of items) {
      ok(slots.has(id) && !seen.has(id));
      ok(positive === undefined || slots.get(id) === positive);
      seen.add(id);
    }
    return items;
  }
  const hits = claims(score.hits, true);
  const misses = claims(score.misses, true);
  const unexpected = claims(score.unexpected, false);
  const gaps = claims(score.gaps);
  const positiveGaps = gaps.filter((id) => slots.get(id)).length;
  ok(hits.length + misses.length + positiveGaps === 10);
  const negatives = 20 - gaps.length + positiveGaps;
  deepStrictEqual(score.precision, [
    hits.length,
    hits.length + unexpected.length,
  ]);
  deepStrictEqual(score.recall, [hits.length, 10]);
  deepStrictEqual(score.falsePositiveRate, [unexpected.length, negatives]);
  deepStrictEqual(score.coverage, [30 - gaps.length, 30]);
  return { hits, misses, unexpected, gaps, negatives };
}

function agreement(score: ReturnType<typeof validate>, reviews: unknown = []) {
  ok(Array.isArray(reviews) && reviews.length <= 30);
  const seen = new Set<string>();
  const labels = ["clean", "problem", "insufficient"];
  let equal = 0;
  let decisive = 0;
  let matches = 0;
  for (const pair of reviews) {
    ok(Array.isArray(pair) && pair.length === 3);
    const [id, left, right] = pair;
    ok(slots.has(id) && !seen.has(id));
    seen.add(id);
    ok(labels.includes(left) && labels.includes(right));
    if (left !== right) continue;
    equal++;
    if (left === "insufficient" || score.gaps.includes(id)) continue;
    decisive++;
    const detected = score.hits.includes(id) || score.unexpected.includes(id);
    if (detected === (left === "problem")) matches++;
  }
  return { equal, pairs: reviews.length, matches, decisive };
}

function readBatch(path: string) {
  const fd = openSync(path, constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    ok(file.isFile() && file.size <= 16384);
    const bytes = Buffer.alloc(file.size + 1);
    ok(readSync(fd, bytes) === file.size);
    const text = new TextDecoder("utf8", { fatal: true })
      .decode(bytes.subarray(0, file.size))
      .trim();
    const input = JSON.parse(text);
    ok(JSON.stringify(input) === text);
    const fields = ["batch", "score", "reviews", "usdCents"];
    ok(Object.keys(input).every((key) => fields.includes(key)));
    ok(Number.isSafeInteger(input.batch) && input.batch > 0);
    return input;
  } finally {
    closeSync(fd);
  }
}

function calibrate(paths: string[]) {
  const batches = paths.length;
  ok(batches >= 1 && batches <= 32);
  const seen = new Set<number>();
  let hits = 0;
  let misses = 0;
  let unexpected = 0;
  let negatives = 0;
  let equal = 0;
  let pairs = 0;
  let matches = 0;
  let decisive = 0;
  let costed = 0;
  let cents = 0;
  const gaps = new Set<string>();
  const detections = new Map<string, number>();
  for (const path of paths) {
    const input = readBatch(path);
    ok(!seen.has(input.batch));
    seen.add(input.batch);
    const score = validate(input.score);
    const review = agreement(score, input.reviews);
    equal += review.equal;
    pairs += review.pairs;
    matches += review.matches;
    decisive += review.decisive;
    if (input.usdCents !== undefined) {
      const cost = input.usdCents;
      ok(Number.isSafeInteger(cost) && cost >= 0 && cost <= 1_000_000_000);
      cents += cost;
      costed++;
    }
    hits += score.hits.length;
    misses += score.misses.length;
    unexpected += score.unexpected.length;
    negatives += score.negatives;
    for (const id of score.gaps) gaps.add(id);
    for (const id of [...score.hits, ...score.unexpected]) {
      detections.set(id, (detections.get(id) ?? 0) + 1);
    }
  }
  const comparable = batches > 1 ? 30 - gaps.size : 0;
  let stable = comparable;
  for (const [id, count] of detections) {
    if (!gaps.has(id) && count !== batches) stable--;
  }
  return {
    version: 1,
    benchmark: 1,
    modelFindings: "advisory",
    batches,
    precision: [hits, hits + unexpected],
    recall: [hits, 10 * batches],
    falsePositiveRate: [unexpected, negatives],
    coverage: [hits + misses + negatives, 30 * batches],
    positiveGaps: 10 * batches - hits - misses,
    negativeGaps: 20 * batches - negatives,
    repeatability: [stable, comparable],
    reviewerAgreement: [equal, pairs],
    humanAgreement: [matches, decisive],
    reviewCoverage: [pairs, 30 * batches],
    costCoverage: [costed, batches],
    usdCentsPerVerifiedFinding: costed === batches ? [cents, hits] : null,
  };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(calibrate(process.argv.slice(2))));
  } catch {
    console.error("Invalid calibration input.");
    process.exitCode = 1;
  }
}
