import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const specUrl = "https://www.thebluealliance.com/swagger/api_v3.json";
const output = "packages/providers/tba/src/generated.ts";
const response = await fetch(specUrl);
if (!response.ok) {
  throw new Error(`Failed to download TBA OpenAPI document: HTTP ${response.status}`);
}

const document = await response.json();
if (!document || typeof document.paths !== "object" || !document.paths) {
  throw new Error("TBA OpenAPI document does not contain a paths object");
}

// Feed the exact document used for runtime metadata into openapi-typescript,
// preventing the generated declarations and runtime route map from drifting
// if the upstream document changes between two downloads.
const temporaryDirectory = mkdtempSync(join(tmpdir(), "fieldview-tba-openapi-"));
const temporarySpec = join(temporaryDirectory, "api-v3.json");

try {
  writeFileSync(temporarySpec, JSON.stringify(document));
  execFileSync(
    "npx",
    ["openapi-typescript", temporarySpec, "-o", output],
    {
      stdio: "inherit",
      // Windows exposes npm executables as .cmd shims; cmd.exe is required
      // to launch those shims. Linux executes npx directly without a shell.
      shell: process.platform === "win32",
    },
  );

  const operationPaths = {};
  for (const [path, pathItem] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(pathItem ?? {})) {
      if (!["get", "put", "post", "delete", "options", "head", "patch", "trace"].includes(method)) {
        continue;
      }
      if (!operation || typeof operation.operationId !== "string") {
        continue;
      }
      if (operationPaths[operation.operationId]) {
        throw new Error(`Duplicate TBA OpenAPI operationId: ${operation.operationId}`);
      }
      operationPaths[operation.operationId] = { method, path };
    }
  }

  const generatedRuntimePaths =
    "\n/** Runtime route metadata generated from the same OpenAPI document as the types above. */\n" +
    "export const operationPaths = " +
    JSON.stringify(operationPaths, null, 2) +
    " as const;\n";

  appendFileSync(output, generatedRuntimePaths);
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
