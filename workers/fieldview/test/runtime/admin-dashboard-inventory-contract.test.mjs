import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const runtimeSource = await readFile(new URL("../../src/runtime/index.ts", import.meta.url), "utf8");
const dashboardSource = await readFile(new URL("../../../../apps/web/src/app/admin/runtime/AdminOperationsDashboard.tsx", import.meta.url), "utf8");

test("admin overview derives team count from the current-season directory without scanning global TeamRuntimes", () => {
  const routeStart = runtimeSource.indexOf('if (url.pathname === "/internal/admin/dashboard"');
  assert.ok(routeStart >= 0, "admin dashboard route must exist");
  const routeEnd = runtimeSource.indexOf("// District discovery is not implemented", routeStart);
  assert.ok(routeEnd > routeStart, "admin dashboard route boundary must exist");
  const route = runtimeSource.slice(routeStart, routeEnd);

  assert.match(route, /registry\/teams\/\$\{year\}\.json/);
  assert.match(route, /team_count: teams\?\.teamCount/);
  assert.doesNotMatch(route, /teams: teamRegistry\.length/);
  assert.doesNotMatch(route, /registry\/runtime-teams\//);
  assert.doesNotMatch(route, /runtimeKeys\("team"\)/);
});

test("admin overview labels the count as discovered teams", () => {
  assert.match(dashboardSource, /\["Discovered teams", overview\?\.current_season\?\.team_count/);
  assert.match(dashboardSource, /does not scan the global TeamRuntime registry/);
});
