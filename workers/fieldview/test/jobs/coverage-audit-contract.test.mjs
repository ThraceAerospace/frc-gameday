import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8");
const start = source.indexOf("export class CoverageAuditWorkflow");
const end = source.indexOf("\nexport default {", start);
const audit = source.slice(start, end);

test("coverage audit isolates each bounded runtime inspection batch in a child Workflow", () => {
  assert.ok(start >= 0 && end > start);
  assert.match(audit, /const auditId = event\.payload\?\.auditId \?\? workflowId/);
  assert.match(audit, /const batchSize = 20/);
  assert.match(audit, /this\.env\.COVERAGE_AUDIT\.create\(/);
  assert.match(audit, /params: \{ year, auditId, cursor: result\.cursor \}/);
  assert.match(audit, /audit-runtime-batch-\$\{cursor\}/);
  assert.doesNotMatch(audit, /while\s*\(cursor\s*</);
  assert.doesNotMatch(audit, /for\s*\(let firstChunk/);
});

test("coverage audit persists progress before dispatching the next child and is cursor-idempotent", () => {
  const persist = audit.indexOf("await store.put(auditKey, JSON.stringify(nextRecord))");
  const dispatch = audit.indexOf('step.do("dispatch-next-coverage-audit-batch"');
  assert.ok(persist >= 0 && dispatch > persist);
  assert.match(audit, /if \(cursor !== record\.cursor\)/);
  assert.match(audit, /Coverage audit record is missing or belongs to another run/);
});

test("coverage audit distinguishes baseline readiness from lifecycle-driven full hydration", () => {
  assert.match(audit, /event_resources_incomplete/);
  assert.match(audit, /team_resources_incomplete/);
  assert.match(audit, /event_baseline_incomplete/);
  assert.match(audit, /team_baseline_incomplete/);
  assert.match(audit, /resource\.endpoint === `\/event\/\$\{item\.key\}`/);
  assert.match(audit, /resource\.endpoint === `\/event\/\$\{item\.key\}\/teams`/);
  assert.match(audit, /resource\.endpoint === `\/team\/\$\{item\.key\}\/events\/\$\{year\}`/);
  assert.match(audit, /stateStatus === "complete" \|\| stateStatus === "available"/);
});

test("coverage audit separates acquired baseline completeness from baseline freshness", () => {
  assert.match(audit, /event_baseline_stale/);
  assert.match(audit, /team_baseline_stale/);
  assert.match(audit, /resource\.last_fetched_at == null && resource\.last_webhook_at == null/);
  assert.match(audit, /const baselineStale = baseline\.some/);
  assert.match(audit, /resource\.status === "stale"/);
  assert.match(audit, /resource\.expires_at != null && resource\.expires_at < Date\.now\(\)/);
});

test("coverage audit failure persistence runs in a separate Workflow invocation", () => {
  assert.match(audit, /action === "record-failure"/);
  assert.match(audit, /persist-coverage-audit-failure/);
  assert.match(audit, /failureWorkflowId = `coverage-audit-\$\{year\}-\$\{auditId\}-failure-/);
  assert.match(audit, /this\.env\.COVERAGE_AUDIT\.create\(/);
  assert.match(audit, /current\?\.workflow_id === auditId/);
  assert.doesNotMatch(audit, /mapWithConcurrency/);
});


test("coverage audit pause and resume target the currently active child Workflow", () => {
  assert.match(source, /active_workflow_id\?: string \| null/);
  assert.match(audit, /active_workflow_id: firstChildId/);
  assert.match(audit, /active_workflow_id: nextChildId/);
  assert.match(audit, /active_workflow_id: null/);
  assert.match(source, /const activeWorkflowId = record\.active_workflow_id \?\? record\.workflow_id/);
  assert.match(source, /const activeWorkflowId = current\.active_workflow_id \?\? current\.workflow_id/);
  assert.equal((source.match(/get\(activeWorkflowId\)/g) ?? []).length, 2);
});
