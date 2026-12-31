/**
 * Computes PWTEST_SHARD_WEIGHTS for the e2e suite from a measured run.
 *
 * Why this is needed at all: Playwright shards by test *count*, not duration,
 * and assigns tests to shards positionally over `allTests()` order. This suite
 * sets fullyParallel and declares no beforeAll/afterAll and no test.describe,
 * so every test is its own shard group - which means splitting a large spec
 * file changes nothing. What does change things is telling Playwright how many
 * tests each shard should take.
 *
 * The problem it solves: graph.spec.ts is 39 tests at ~5.5s each, over half the
 * suite's total runtime, and it sits as one contiguous block in the ordering.
 * An even split by count drops most of that block into one shard, which then
 * runs three times longer than the others and sets the whole job's wall clock.
 *
 * Usage:
 *   PLAYWRIGHT_JSON_OUTPUT_NAME=report.json npx playwright test --reporter=json
 *   node scripts/shard-weights.mjs report.json 4
 *
 * The weights it prints sum to the test count, which is deliberate: Playwright
 * computes each shard's size as floor(weight * total / sumOfWeights), so when
 * the weights sum to the total they *are* the per-shard counts, exactly.
 */
import { readFileSync } from "node:fs";

const [, , reportPath, shardsArg] = process.argv;
if (!reportPath) {
  console.error("usage: node scripts/shard-weights.mjs <playwright-json-report> [shards=4]");
  process.exit(1);
}
const SHARDS = Number(shardsArg ?? 4);
if (!Number.isInteger(SHARDS) || SHARDS < 2) {
  console.error(`shards must be an integer >= 2, got ${shardsArg}`);
  process.exit(1);
}

const report = JSON.parse(readFileSync(reportPath, "utf8"));

/*
 * Walk order matters and is not incidental: the JSON reporter emits suites in
 * the same order as `playwright test --list`, which is the order sharding
 * works over. Verified by comparing both for all 150 tests.
 */
const durations = [];
const walk = (suite, inherited) => {
  const file = suite.file ?? inherited;
  for (const spec of suite.specs ?? []) {
    let ms = 0;
    for (const test of spec.tests ?? []) {
      for (const result of test.results ?? []) ms += result.duration;
    }
    // Title included because a parameterised test - draft-recovery.spec.ts
    // declares two from a loop - reports the same file:line for every case.
    durations.push({ id: `${file ?? spec.file}:${spec.line} ${spec.title}`, ms });
  }
  for (const child of suite.suites ?? []) walk(child, file);
};
for (const suite of report.suites ?? []) walk(suite, suite.file);

if (durations.length === 0) {
  console.error(`no tests found in ${reportPath} - was it written by --reporter=json?`);
  process.exit(1);
}

const total = durations.reduce((a, t) => a + t.ms, 0);
const prefix = [0];
for (const t of durations) prefix.push(prefix.at(-1) + t.ms);
const spanMs = (from, to) => prefix[to] - prefix[from];

/*
 * Minimise the slowest shard, because that is what a job's wall clock is. The
 * split has to stay contiguous - weights can only move the boundaries, never
 * reorder tests - so this is the classic "partition an array into k contiguous
 * parts" problem, solved exactly by binary searching the answer.
 */
function cutsFor(limit) {
  const counts = [];
  let start = 0;
  for (let shard = 0; shard < SHARDS; shard++) {
    const remaining = SHARDS - shard - 1;
    let end = start;
    // Leave at least one test for every shard after this one.
    while (end < durations.length - remaining && spanMs(start, end + 1) <= limit) end++;
    if (end === start) return null; // A single test exceeds the limit.
    counts.push(end - start);
    start = end;
  }
  return start === durations.length ? counts : null;
}

let lo = Math.max(...durations.map((t) => t.ms));
let hi = total;
let best = cutsFor(hi);
while (lo <= hi) {
  const mid = Math.floor((lo + hi) / 2);
  const counts = cutsFor(mid);
  if (counts) {
    best = counts;
    hi = mid - 1;
  } else {
    lo = mid + 1;
  }
}

/* What the equal split Playwright would use by default costs, for comparison. */
const even = [];
for (let i = 0; i < SHARDS; i++) {
  even.push(Math.floor(durations.length / SHARDS) + (i < durations.length % SHARDS ? 1 : 0));
}
const spansOf = (counts) => {
  const out = [];
  let at = 0;
  for (const c of counts) {
    out.push(spanMs(at, at + c));
    at += c;
  }
  return out;
};
const s = (ms) => `${(ms / 1000).toFixed(1)}s`;

const evenSpans = spansOf(even);
const bestSpans = spansOf(best);

console.log(`${durations.length} tests, ${s(total)} of test time, ${SHARDS} shards\n`);
console.log(`default (by count) ${even.join(":")}`);
evenSpans.forEach((v, i) => console.log(`  shard ${i + 1}: ${s(v)}`));
console.log(`  slowest: ${s(Math.max(...evenSpans))}\n`);
console.log(`weighted (by time) ${best.join(":")}`);
bestSpans.forEach((v, i) => console.log(`  shard ${i + 1}: ${s(v)}`));
console.log(`  slowest: ${s(Math.max(...bestSpans))}\n`);
console.log(`saves ${s(Math.max(...evenSpans) - Math.max(...bestSpans))} off the critical path`);
console.log(`\nPWTEST_SHARD_WEIGHTS=${best.join(":")}`);
