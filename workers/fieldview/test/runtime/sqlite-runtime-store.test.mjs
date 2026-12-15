import assert from "node:assert/strict";
import test from "node:test";
import { SqliteRuntimeStore } from "../../src/runtime/sqlite-runtime-store.ts";

function createStorage(importedRecordCount) {
  const legacyDeletes = [];
  const sql = {
    exec(statement) {
      if (statement.startsWith("SELECT imported_record_count FROM store_migrations")) {
        return { toArray: () => importedRecordCount === null ? [] : [{ imported_record_count: importedRecordCount }] };
      }
      if (statement.startsWith("DELETE FROM runtime_metadata")) {
        return { rowsWritten: 1 };
      }
      throw new Error("Unexpected SQL statement: " + statement);
    },
  };
  return {
    storage: {
      sql,
      async delete(key) {
        legacyDeletes.push(key);
        return true;
      },
    },
    legacyDeletes,
  };
}

test("SQL-backed delete does not write legacy KV after the migration marker exists", async () => {
  const { storage, legacyDeletes } = createStorage(12);
  const store = new SqliteRuntimeStore(storage);

  assert.equal(await store.delete("runtime:obsolete-record"), true);
  assert.deepEqual(legacyDeletes, []);
});

test("SQL-backed delete removes the legacy KV key while migration is incomplete", async () => {
  const { storage, legacyDeletes } = createStorage(null);
  const store = new SqliteRuntimeStore(storage);

  assert.equal(await store.delete("runtime:obsolete-record"), true);
  assert.deepEqual(legacyDeletes, ["runtime:obsolete-record"]);
});
