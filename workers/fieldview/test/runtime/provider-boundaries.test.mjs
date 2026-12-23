import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const repositoryRoot = process.cwd();
const applicationRoots = [
  "apps/web/src",
  "workers/fieldview/src",
  "packages/domain/src",
  "packages/analytics/src",
];
const providerHostPattern = /(?:www\.thebluealliance\.com\/api\/v3|api\.thebluealliance\.com|api\.statbotics\.io|api\.frc-colors\.com|api\.firstinspires\.com|frc-api\.firstinspires\.org)/i;

async function collectSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(absolutePath)));
    } else if (/\.(?:ts|tsx|mts|cts)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      files.push(absolutePath);
    }
  }
  return files;
}

async function importsFrom(filePath, source) {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  return sourceFile.statements
    .filter((statement) =>
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier),
    )
    .map((statement) => statement.moduleSpecifier.text);
}

test("web application and domain packages do not own upstream provider transport", async () => {
  const files = [];
  for (const root of applicationRoots) {
    files.push(...(await collectSourceFiles(path.join(repositoryRoot, root))));
  }
  const violations = [];
  for (const filePath of files) {
    const source = await readFile(filePath, "utf8");
    if (providerHostPattern.test(source)) {
      violations.push(`${path.relative(repositoryRoot, filePath)} contains an upstream provider host`);
    }
    if (path.relative(repositoryRoot, filePath).startsWith("apps/web/")) {
      for (const specifier of await importsFrom(filePath, source)) {
        if (/^@fieldview\/provider-(?:tba|statbotics|frc-colors)$/.test(specifier) ||
            /(?:^|\/)packages\/providers\//.test(specifier)) {
          violations.push(`${path.relative(repositoryRoot, filePath)} imports low-level provider package ${specifier}`);
        }
      }
    }
  }
  assert.deepEqual(violations, [], [
    "The browser consumes runtime/domain contracts. Provider transport and credentials belong in provider packages and the Cloudflare runtime.",
    ...violations,
  ].join("\n"));
});

test("raw generated provider declarations are imported only within provider packages", async () => {
  const files = [];
  for (const root of applicationRoots) {
    files.push(...(await collectSourceFiles(path.join(repositoryRoot, root))));
  }
  const violations = [];
  for (const filePath of files) {
    if (path.relative(repositoryRoot, filePath).startsWith("packages/providers/")) continue;
    const source = await readFile(filePath, "utf8");
    for (const specifier of await importsFrom(filePath, source)) {
      if (/provider.*generated|generated.*provider/i.test(specifier)) {
        violations.push(`${path.relative(repositoryRoot, filePath)} imports raw provider declaration ${specifier}`);
      }
    }
  }
  assert.deepEqual(violations, [], [
    "Generated provider declarations must be adapted and re-exported by their owning provider package.",
    ...violations,
  ].join("\n"));
});
