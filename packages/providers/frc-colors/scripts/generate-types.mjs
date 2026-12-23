import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const specUrl = "https://api.frc-colors.com/openapi.json";
const output = "packages/providers/frc-colors/src/generated.ts";
const typesOutput = "packages/providers/frc-colors/src/types.ts";

async function main() {
  let response;
  try {
    response = await fetch(specUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    if (existsSync(output)) {
      console.warn(`FRC Colors OpenAPI fetch failed; keeping existing generated types. ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    throw new Error(`FRC Colors OpenAPI fetch failed and no generated types are available: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!response.ok) {
    if (existsSync(output)) {
      console.warn(`FRC Colors OpenAPI fetch failed with HTTP ${response.status}; keeping existing generated types.`);
      return;
    }
    throw new Error(`FRC Colors OpenAPI fetch failed: HTTP ${response.status} (${specUrl})`);
  }

  const spec = await response.json();
  if (!spec?.paths) {
    throw new Error("FRC Colors OpenAPI document is missing paths");
  }
  spec.components ??= {};

  const teamRoute = Object.entries(spec.paths).find(([path, item]) =>
    /\/v1\/team\/\{[^}]+\}$/.test(path) && typeof item?.get === "object",
  );
  if (!teamRoute) {
    throw new Error("FRC Colors OpenAPI document does not describe GET /v1/team/{teamNumber}");
  }

  const [teamPath, pathItem] = teamRoute;
  if (!pathItem.get.operationId) {
    pathItem.get.operationId = "getTeamColorsByTeamNumber";
  }

  const directory = mkdtempSync(join(tmpdir(), "fieldview-frc-colors-"));
  try {
    const schemaFile = join(directory, "openapi.json");
    writeFileSync(schemaFile, JSON.stringify(spec));
    execFileSync(
      "npx",
      ["openapi-typescript", schemaFile, "-o", output],
      {
        stdio: "inherit",
        // Windows exposes npm executables as .cmd shims; cmd.exe is required
        // to launch those shims. Linux executes npx directly without a shell.
        shell: process.platform === "win32",
      },
    );

    const types = [
      "/** Public FRC Colors types derived from the upstream OpenAPI document. */",
      'export type * from "./generated.js";',
      'import type { paths } from "./generated.js";',
      "",
      "type JsonResponse<Operation> = Operation extends {",
      '  responses: { 200: { content: { "application/json": infer Body } } };',
      "} ? Body : never;",
      "",
      `export type FRCColorsTeam = JsonResponse<paths[${JSON.stringify(teamPath)}]["get"]>;`,
      "",
    ].join("\n");
    writeFileSync(typesOutput, types);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
