import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const jobsSource = await readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8");

test("runtime job status reads do not scan unused history records", () => {
  const routeStart = jobsSource.indexOf('if (url.pathname === "/internal/admin/runtime-job"');
  const getStart = jobsSource.indexOf('if (request.method === "GET")', routeStart);
  const getEnd = jobsSource.indexOf('let action = String(value.action', getStart);
  assert.ok(routeStart >= 0 && getStart > routeStart && getEnd > getStart, "runtime job GET route must exist");
  const getRoute = jobsSource.slice(getStart, getEnd);

  assert.doesNotMatch(getRoute, /\.list\(/);
  assert.doesNotMatch(getRoute, /history_count/);
  assert.match(getRoute, /admin\/runtime-jobs\/\$\{pointer\.workflow_id\}\.json/);
});
