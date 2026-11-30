import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const runtimeSource = await readFile(new URL("../../src/runtime/index.ts", import.meta.url), "utf8");
const dashboardSource = await readFile(new URL("../../../../apps/web/src/app/admin/runtime/AdminOperationsDashboard.tsx", import.meta.url), "utf8");

test("admin inventory scans only a bounded D1 prefix page", () => {
  const routeStart = runtimeSource.indexOf('if (url.pathname === "/internal/admin/inventory"');
  const routeEnd = runtimeSource.indexOf('if (url.pathname === "/internal/admin/entity"', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, "inventory route must exist");
  const route = runtimeSource.slice(routeStart, routeEnd);

  assert.match(route, /prefix: markerPrefix,[\s\S]*?limit,[\s\S]*?cursor: markerCursor/);
  assert.match(route, /next_cursor: nextCursor/);
  assert.match(route, /startsWith\(searchPrefix\)/);
  assert.doesNotMatch(route, /do\s*\{/);
  assert.doesNotMatch(route, /\.includes\(query\)/);
  assert.doesNotMatch(route, /limit:\s*1000/);
});

test("admin inventory UI uses prefix search and keyset pagination", () => {
  assert.match(dashboardSource, /Event key prefix/);
  assert.match(dashboardSource, /Team number or key prefix/);
  assert.match(dashboardSource, /cursorHistory/);
  assert.match(dashboardSource, /loadInventory\(page\.next_cursor\)/);
  assert.doesNotMatch(dashboardSource, /page\?\.total/);
});
