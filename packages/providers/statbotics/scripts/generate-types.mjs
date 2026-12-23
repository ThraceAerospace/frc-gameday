import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.env.STATBOTICS_OPENAPI_URL?.trim() || "https://api-statbotics.popcornpenguins.com/openapi.json";
const output = "packages/providers/statbotics/src/generated.ts";

async function generatedOutputContainsFieldViewSchemas(path) {
  const { readFile } = await import("node:fs/promises");
  return (await readFile(path, "utf8")).includes("FieldViewStatbotics");
}

async function main() {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    if (existsSync(output) && !await generatedOutputContainsFieldViewSchemas(output)) {
      console.warn(`Statbotics OpenAPI fetch failed; keeping existing upstream-generated types. ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    throw new Error(`Statbotics OpenAPI fetch failed and no generated types exist: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!response.ok) {
    if (existsSync(output) && !await generatedOutputContainsFieldViewSchemas(output)) {
      console.warn(`Statbotics OpenAPI fetch failed with HTTP ${response.status}; keeping existing upstream-generated types.`);
      return;
    }
    throw new Error(`Statbotics OpenAPI fetch failed: HTTP ${response.status} (${url})`);
  }

  const spec = await response.json();
  if (!spec?.paths) throw new Error("Statbotics OpenAPI document is missing paths");

  const directory = mkdtempSync(join(tmpdir(), "fieldview-statbotics-"));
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
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
