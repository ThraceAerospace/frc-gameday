import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const jobsSource = await readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8");
const clientSource = await readFile(new URL("../../src/jobs/discovery-client.ts", import.meta.url), "utf8");

test("workflow history reads only the requested newest index records", () => {
  const start = jobsSource.indexOf('const page = await store.list({', jobsSource.indexOf('const limit = Math.min(100'));
  const end = jobsSource.indexOf('return Response.json({ type, runs, total:', start);
  assert.ok(start >= 0 && end > start, "workflow history must use the bounded index list");
  const block = jobsSource.slice(start, end);
  assert.match(block, /limit,\s*descending: true,\s*includeValues: true/);
  assert.match(block, /const entries = page\.records \?\? \[\]/);
  assert.doesNotMatch(block, /store\.get\(/, "index values should be reused instead of read again");
  assert.match(block, /await store\.put\(key, JSON\.stringify\(record\)\)/);
});

test("workflow history response distinguishes displayed runs from older entries", () => {
  assert.match(jobsSource, /total: runs\.length, has_more: page\.truncated/);
});

test("discovery client returns parsed values only when explicitly requested", () => {
  assert.match(clientSource, /includeValues\?: boolean/);
  assert.match(clientSource, /options\.includeValues\s*\?\s*page\.map\(\(key\) => \(\{ key, value: JSON\.parse\(entries\.get\(key\)!\)/);
});
