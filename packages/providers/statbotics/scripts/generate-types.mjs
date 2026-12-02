import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.env.STATBOTICS_OPENAPI_URL?.trim() || "https://api.statbotics.io/openapi.json";

async function main() {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    if (existsSync("packages/providers/statbotics/src/generated.ts")) {
      console.warn(`Statbotics OpenAPI fetch failed; keeping the existing generated types. ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    throw new Error(`Statbotics OpenAPI fetch failed and no generated types are available: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!response.ok) {
    if (existsSync("packages/providers/statbotics/src/generated.ts")) {
      console.warn(`Statbotics OpenAPI fetch failed with HTTP ${response.status}; keeping the existing generated types. (${url})`);
      return;
    }
    throw new Error(`Statbotics OpenAPI fetch failed: HTTP ${response.status} (${url})`);
  }

  const spec = await response.json();
  if (!spec?.paths || !spec?.components) {
    throw new Error("Statbotics OpenAPI document is missing paths/components");
  }

  const directory = mkdtempSync(join(tmpdir(), "fieldview-statbotics-"));
  try {
    const schemaFile = join(directory, "openapi.json");
    writeFileSync(schemaFile, JSON.stringify(spec));
    execFileSync(
      process.platform === "win32" ? "npx.cmd" : "npx",
      ["openapi-typescript", schemaFile, "-o", "packages/providers/statbotics/src/generated.ts"],
      { stdio: "inherit" },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
