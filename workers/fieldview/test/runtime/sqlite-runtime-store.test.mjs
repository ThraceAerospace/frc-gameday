import assert from "node:assert/strict";
import test from "node:test";
import { SqliteRuntimeStore } from "../../src/runtime/sqlite-runtime-store.ts";

test("SQL-backed deletes never touch legacy Durable Object KV storage", async () => {
  const legacyDeletes = [];
  const storage = {
    sql: {
      exec(statement) {
        if (statement.startsWith("DELETE FROM runtime_metadata")) {
          return { rowsWritten: 1 };
        }
        throw new Error("Unexpected SQL statement: " + statement);
      },
    },
    async delete(key) {
      legacyDeletes.push(key);
      return true;
    },
  };
  const store = new SqliteRuntimeStore(storage);

  assert.equal(await store.delete("runtime:obsolete-record"), true);
  assert.deepEqual(legacyDeletes, []);
});
