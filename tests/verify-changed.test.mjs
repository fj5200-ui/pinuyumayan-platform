import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

test("changed-worktree verification selects affected builds and falls back for shared inputs", t => {
  const checkout = mkdtempSync(join(tmpdir(), "pinu-verify-changed-"));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8" }).trim();
  const write = (path, text) => {
    const file = join(checkout, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  git("init", "--quiet");
  git("config", "user.name", "Verification Fixture");
  git("config", "user.email", "fixture@example.invalid");
  mkdirSync(join(checkout, "scripts"));
  copyFileSync(new URL("../scripts/verify-changed.mjs", import.meta.url), join(checkout, "scripts/verify-changed.mjs"));
  write("apps/api/src/example.ts", "export {};\n");
  git("add", ".");
  git("commit", "-qm", "Fixture baseline");
  const base = git("rev-parse", "HEAD");
  const plan = () => JSON.parse(execFileSync(process.execPath, [join(checkout, "scripts/verify-changed.mjs"), base, "--plan"], {
    encoding: "utf8",
  }));

  assert.deepEqual(plan(), { base, files: 0, fullBuild: false, apiTypecheck: false, webBuild: false });
  write("apps/api/src/example.ts", "export const value = 1;\n");
  git("commit", "-qam", "Example API change");
  assert.deepEqual(plan(), { base, files: 1, fullBuild: false, apiTypecheck: true, webBuild: false });
  write("apps/web/app/example.ts", "export {};\n");
  assert.deepEqual(plan(), { base, files: 2, fullBuild: false, apiTypecheck: true, webBuild: true });
  git("restore", "--source", base, "apps/api/src/example.ts");
  assert.deepEqual(plan(), { base, files: 1, fullBuild: false, apiTypecheck: false, webBuild: true });
  rmSync(join(checkout, "apps/web/app/example.ts"));

  write("apps/android/language-core/probe.kt", "");
  write("docs/verification/fixture/check.json", "{}");
  assert.deepEqual(plan(), { base, files: 2, fullBuild: false, apiTypecheck: false, webBuild: false });
  for (const input of ["packages/platform-contract/example.ts", "apps/api/migrations/example.sql", "package-lock.json", ".github/example.yml"]) {
    write(input, "");
    assert.deepEqual(plan(), { base, files: 3, fullBuild: true, apiTypecheck: true, webBuild: true });
    rmSync(join(checkout, input));
  }
  rmSync(join(checkout, "apps/api/src/example.ts"));
  assert.deepEqual(plan(), { base, files: 3, fullBuild: false, apiTypecheck: true, webBuild: false });
});
