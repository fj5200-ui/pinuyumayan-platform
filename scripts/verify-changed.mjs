import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const repository = fileURLToPath(new URL("../", import.meta.url));
const apiSource = /^apps\/api\/src\//u;
const webSource = /^apps\/web\/(app|components|lib|public)\//u;
const separateScope = /^(apps\/android\/|docs\/(progress|verification)\/)/u;

const git = (...args) => execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trimEnd();
const paths = (value) => value.split("\0").filter(Boolean);

function planChanges(reference) {
  const ref = git("rev-parse", "--verify", "--end-of-options", reference + "^{commit}");
  const base = git("merge-base", "HEAD", ref);
  const changed = new Set([
    ...paths(git("diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", base, "--")),
    ...paths(git("ls-files", "--others", "--exclude-standard", "-z")),
  ]);
  const files = [...changed];
  const fullBuild = files.some(file => !apiSource.test(file) && !webSource.test(file) && !separateScope.test(file));
  return {
    base,
    files: files.length,
    fullBuild,
    apiTypecheck: fullBuild || files.some(file => apiSource.test(file)),
    webBuild: fullBuild || files.some(file => webSource.test(file)),
  };
}

const npm = (...args) => process.env.npm_execpath
  ? [process.execPath, process.env.npm_execpath, ...args]
  : ["npm", ...args];

function run(name, [command, ...args], env = process.env) {
  console.log("開始 " + name);
  const started = performance.now();
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd: repository, env, stdio: "inherit" });
    child.on("error", error => console.error(name, error.message));
    child.on("close", code => {
      resolve({ name, passed: code === 0, elapsedMs: Math.round(performance.now() - started) });
    });
  });
}

const [reference, option, ...extra] = process.argv.slice(2);
if (!reference || reference.startsWith("-") || (option && option !== "--plan") || extra.length) {
  console.error("使用方式 npm run verify:changed -- <Git 基準> [--plan]");
  process.exitCode = 2;
} else {
  try {
    const plan = planChanges(reference);
    console.log(JSON.stringify(plan));
    if (option !== "--plan") {
      const started = performance.now();
      const jobs = [
        run("完整 Node 測試", npm("run", "test:shard"), { ...process.env, PINU_TEST_SHARD: "1/1" }),
        run("進度 Python 測試", ["python3", "-m", "unittest", "discover", "-s", "tests", "-p", "test*.py"]),
      ];
      if (plan.apiTypecheck) jobs.push(run("API 型別檢查", npm("run", "typecheck", "--workspace", "apps/api")));
      if (plan.webBuild) jobs.push(run("Web 建置", npm("run", "build:web")));
      const results = await Promise.all(jobs);
      console.log(JSON.stringify({ checks: results, elapsedMs: Math.round(performance.now() - started) }));
      if (results.some(check => !check.passed)) process.exitCode = 1;
    }
  } catch (error) {
    console.error("無法判定變更範圍", error.message);
    process.exitCode = 1;
  }
}
