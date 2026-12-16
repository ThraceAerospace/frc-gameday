import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const runtimeSource = await readFile(new URL("../../src/runtime/index.ts", import.meta.url), "utf8");
const dashboardSource = await readFile(new URL("../../../../apps/web/src/app/admin/runtime/AdminOperationsDashboard.tsx", import.meta.url), "utf8");
const jobsSource = await readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8");

test("admin overview reads only current-season discovery manifests for inventory counts", () => {
  const routeStart = runtimeSource.indexOf('if (url.pathname === "/internal/admin/overview"');
  assert.ok(routeStart >= 0, "admin overview route must exist");
  const routeEnd = runtimeSource.indexOf("// District discovery is not implemented", routeStart);
  assert.ok(routeEnd > routeStart, "admin overview route boundary must exist");
  const route = runtimeSource.slice(routeStart, routeEnd);

  assert.match(route, /discovery\/events\/\$\{year\}\.json/);
  assert.match(route, /discovery\/teams\/\$\{year\}\.json/);
  assert.match(route, /event_count: events\?\.events\?\.length/);
  assert.match(route, /team_count: teams\?\.teamCount/);
  assert.doesNotMatch(route, /registry\/runtime-(teams|events)\//);
  assert.doesNotMatch(route, /\.list\(/);
});

test("admin overview labels both counts as discovered entities", () => {
  assert.match(dashboardSource, /\["Discovered events", overview\?\.current_season\?\.event_count/);
  assert.match(dashboardSource, /\["Discovered teams", overview\?\.current_season\?\.team_count/);
  assert.match(dashboardSource, /Inspection-only summary of the published discovery directory/);
});

test("Team Investigation cache rebuild is an explicit supported admin operation", () => {
  assert.match(dashboardSource, /season-analytics-refresh-teams/);
  assert.match(dashboardSource, /Rebuild Team Investigation caches/);
  assert.match(dashboardSource, /seasonAnalytics: eventKey/);
  assert.match(runtimeSource, /internal\/admin\/team-season-analytics/);
  assert.match(runtimeSource, /team-season-analytics/);
});

test("event-wide Team Investigation rebuild is a durable runtime admin job", () => {
  assert.match(runtimeSource, /body\.kind==="event"&&body\.action==="season-analytics-refresh-teams"/);
  assert.match(runtimeSource, /operation: "team-season-analytics"/);
  assert.match(runtimeSource, /seasonAnalytics\?"/);
  assert.match(jobsSource, /"team-season-analytics"/);
  assert.match(jobsSource, /operation === "team-season-analytics"/);
});

test("rebuilt admin dashboard does not expose retired alarm-task compatibility controls", () => {
  assert.doesNotMatch(dashboardSource, /legacy task|polling/i);
  assert.match(dashboardSource, /Overview/);
  assert.match(dashboardSource, /Runtime directory/);
  assert.match(dashboardSource, /Season workflows/);
  assert.match(dashboardSource, /Realtime multiplexer/);
});

test("System tab does not duplicate season discovery controls from Workflows", () => {
  const systemStart = dashboardSource.indexOf('{tab === "system"');
  const systemEnd = dashboardSource.indexOf("<footer", systemStart);
  assert.ok(systemStart >= 0 && systemEnd > systemStart);
  const systemPanel = dashboardSource.slice(systemStart, systemEnd);
  assert.doesNotMatch(systemPanel, /Season discovery|discover-year/);
  assert.match(dashboardSource, /Season discovery/);
});

test("every dashboard mutation action is accepted by its owning admin route", () => {
  const eventActions = ["refresh", "recalculate", "statbotics-refresh", "resource-refresh", "seed-event-teams"];
  for (const action of eventActions) {
    assert.ok(dashboardSource.includes(`dispatch("event", "${action}"`), `event UI action ${action}`);
    assert.ok(runtimeSource.includes(`"${action}"`), `event runtime action ${action}`);
  }

  const teamActions = ["refresh", "seed", "season-analytics-refresh"];
  for (const action of teamActions) {
    assert.ok(dashboardSource.includes(`dispatch("team", "${action}"`), `team UI action ${action}`);
    assert.ok(runtimeSource.includes(`"${action}"`), `team runtime action ${action}`);
  }

  assert.ok(dashboardSource.includes('dispatch("event", "season-analytics-refresh-teams"'));
  assert.match(runtimeSource, /body\.kind==="event"&&body\.action==="season-analytics-refresh-teams"/);
  assert.ok(dashboardSource.includes('dispatch("system", "discover-year"'));
  assert.match(jobsSource, /url\.pathname === "\/internal\/admin\/discover-year" && request\.method === "POST"/);
  for (const action of ["coverage-audit-start", "coverage-audit-continue", "coverage-audit-pause"]) {
    assert.ok(dashboardSource.includes(action), `coverage UI action ${action}`);
    assert.ok(runtimeSource.includes(action), `coverage runtime action ${action}`);
  }
});

test("unsupported dashboard operations are surfaced as errors, never as accepted work", () => {
  assert.match(dashboardSource, /if \(!response\.ok\) throw new Error\(body\.error \?\? "Operation failed"\)/);
  assert.match(runtimeSource, /Unsupported event operation/);
  assert.match(runtimeSource, /Unsupported team operation/);
  assert.match(runtimeSource, /Unsupported system operation/);
});
