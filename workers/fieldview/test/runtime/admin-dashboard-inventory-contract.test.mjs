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
