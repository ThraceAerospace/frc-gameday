import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../../src/jobs/runtime-admin.ts", import.meta.url), "utf8");

test("RuntimeAdminWorkflow can recover its initial record from its immutable Workflow payload", () => {
  const start = source.indexOf('step.do("ensure-runtime-admin-job"');
  const end = source.indexOf("let latest = initial;", start);
  assert.ok(start >= 0 && end > start, "startup must ensure the job record before dispatching work");
  const ensure = source.slice(start, end);
  assert.match(ensure, /read<RuntimeAdminRecord>\(store, key\)/);
  assert.match(ensure, /stored\.workflow_id !== p\.workflowId/);
  assert.match(ensure, /stored\.operation !== p\.operation/);
  assert.match(ensure, /stored\.year !== p\.year/);
  assert.match(ensure, /const recovered = initialRecord\(p\)/);
  assert.match(ensure, /await write\(store, key, recovered\)/);
  assert.doesNotMatch(ensure, /Runtime admin job record is missing/);
});

test("RuntimeAdminWorkflow retains its latest in-memory record if a D1 read misses", () => {
  assert.match(source, /let latest = initial;/);
  assert.match(source, /read<RuntimeAdminRecord>\(createDiscoveryServiceClient\(this\.env\), key\) \?\? latest/);
  assert.match(source, /latest = next;/);
  assert.match(source, /latest = failed;/);
});
