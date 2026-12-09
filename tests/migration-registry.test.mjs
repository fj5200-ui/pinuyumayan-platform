// Z1-02 (V3.2 Batch 2): migration registry — the migrations directory IS the
// registry (scripts/migrate-guarded.sh applies one named file; there is no
// central list to drift). Frozen on main: 001-041, 045, 046 (43 files).
// 042-044 are candidate-only and must be absent; 047 is forbidden (rejected
// Batch 1 slice zai/v32-batch1-events) and must never be recreated; 048 is
// RESERVED as the next clean migration number and must not be created in Batch 2.
import test from "node:test";
import assert from "node:assert/strict";
import {readdirSync, statSync} from "node:fs";

const dir = new URL("../apps/api/migrations/", import.meta.url);
const EXPECTED = [
  ...Array.from({length: 41}, (_, i) => String(i + 1).padStart(3, "0")),
  "045", "046",
];
const CANDIDATE_ONLY = ["042", "043", "044"];
const FORBIDDEN = ["047"];
const RESERVED = ["048"];

test("migration registry: frozen set present, 042-044/047/048 absent, no strays", () => {
  const files = readdirSync(dir).sort();
  const numbers = new Map();
  for (const f of files) {
    const m = /^(\d{3})-([a-z0-9-]+)\.sql$/.exec(f);
    assert.ok(m, `unexpected migration filename: ${f}`);
    assert.ok(!numbers.has(m[1]), `duplicate migration number ${m[1]}: ${f}`);
    assert.ok(m[2].length > 0, `migration ${m[1]} has an empty slug`);
    assert.ok(statSync(new URL(f, dir)).size > 0, `empty migration file: ${f}`);
    numbers.set(m[1], f);
  }
  assert.equal(files.length, 43, `expected 43 migration files, found ${files.length}`);
  for (const n of EXPECTED) assert.ok(numbers.has(n), `missing expected migration ${n}`);
  for (const n of CANDIDATE_ONLY) assert.ok(!numbers.has(n), `candidate-only migration ${n} must be absent from main`);
  for (const n of FORBIDDEN) assert.ok(!numbers.has(n), `forbidden migration ${n} must never exist`);
  for (const n of RESERVED) assert.ok(!numbers.has(n), `reserved migration ${n} must not be created in Batch 2`);
  const unexpected = [...numbers.keys()].filter((n) => !EXPECTED.includes(n));
  assert.deepEqual(unexpected, [], `unexpected migration numbers present: ${unexpected.join(", ")}`);
  console.log(`migration-registry: files=${files.length} present=${EXPECTED.length} ` +
    `candidate-only-absent=${CANDIDATE_ONLY.join(",")} forbidden-absent=${FORBIDDEN.join(",")} reserved-absent=${RESERVED.join(",")}`);
});
