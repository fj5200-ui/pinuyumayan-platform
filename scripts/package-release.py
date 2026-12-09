#!/usr/bin/env python3
"""Build immutable Web/API candidates from one exact Git revision.

This command never deploys a service, runs a database migration, or reads runtime
credentials. It retains its unique output directory on both success and failure.
"""
import argparse
import datetime as dt
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile

GENERATION = "rebuild-20261206-1820"
INPUTS = ("package.json", "package-lock.json", "apps/web", "apps/api",
          "packages/platform-contract", "packages/pds-foundation", "docs/design-v29/routes.json", "deploy/release")
RUNTIME_FILES = {
    "api": ("package.json", "package-lock.json", "apps/api",
            "apps/web/package.json", "packages/platform-contract"),
    "web": ("package.json", "package-lock.json", "apps/web", "apps/api/package.json"),
}
SAFE_ENV = {k: v for k, v in os.environ.items()
            if k in {"PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "DOCKER_HOST", "DOCKER_CONTEXT"}}
SAFE_ENV.update(NEXT_TELEMETRY_DISABLED="1", CI="true")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_file(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n")


def capture(args, cwd=None):
    return subprocess.check_output(args, cwd=cwd, env=SAFE_ENV, stderr=subprocess.PIPE)


def git(repo, *args):
    return capture(["git", "-C", str(repo), *args])


def check_source(repo, source):
    if not re.fullmatch(r"[a-f0-9]{40}", source):
        raise ValueError("source must be a full lowercase Git commit")
    if git(repo, "cat-file", "-t", source).strip() != b"commit":
        raise ValueError("source must identify a commit")
    entries = git(repo, "ls-tree", "-rz", source, "--", *INPUTS).split(b"\0")
    found = []
    for entry in filter(None, entries):
        meta, raw_path = entry.split(b"\t", 1)
        mode, kind, _ = meta.split()
        path = raw_path.decode("utf-8")
        parts = Path(path).parts
        if mode not in (b"100644", b"100755") or kind != b"blob":
            raise ValueError("release inputs cannot contain symlinks or submodules: " + path)
        if any(p in {".git", "node_modules", ".next", "__pycache__"} for p in parts):
            raise ValueError("generated or repository internals in release inputs: " + path)
        if any(p.startswith(".env") or p in {".npmrc", ".pypirc", ".yarnrc", ".yarnrc.yml"} for p in parts) or Path(path).suffix.lower() in {
            ".pem", ".key", ".p12", ".pfx", ".dump", ".bak"
        }:
            raise ValueError("credential/backup-shaped file in release inputs: " + path)
        found.append(path)
    required = {"package.json", "package-lock.json", "apps/web/package.json",
                "apps/api/package.json", "deploy/release/Dockerfile.web",
                "deploy/release/Dockerfile.api", "deploy/release/smoke-web.mjs"}
    if not required.issubset(found):
        raise ValueError("release source is incomplete")
    return sorted(found)


def export_source(repo, source, destination, archive):
    check_source(repo, source)
    capture(["git", "-C", str(repo), "archive", "--format=tar",
             "--output=" + str(archive), source, *INPUTS])
    destination.mkdir()
    with tarfile.open(archive) as tar:
        for item in tar.getmembers():
            resolved = (destination / item.name).resolve()
            if not resolved.is_relative_to(destination.resolve()) or not (item.isfile() or item.isdir()):
                raise ValueError("unsafe archive member")
        tar.extractall(destination, filter="data")


def inventory(root, selections):
    result = {}
    for name in selections:
        path = root / name
        if not path.exists():
            raise ValueError("missing runtime input: " + name)
        paths = [path] if path.is_file() else path.rglob("*")
        for item in paths:
            if item.is_symlink():
                raise ValueError("unexpected runtime source symlink")
            if item.is_file():
                result[item.relative_to(root).as_posix()] = digest(item.read_bytes())
    return dict(sorted(result.items()))


def dependencies(root, role):
    lock = json.loads((root / "package-lock.json").read_text())["packages"]
    modules = root / "node_modules"
    found = {}
    for item in modules.rglob("*"):
        if item.is_symlink() and not item.resolve().is_relative_to(root.resolve()):
            raise ValueError("dependency symlink escapes context")
        if item.is_file() and item.name == "package.json":
            key = item.parent.relative_to(root).as_posix()
            if key in lock and not lock[key].get("link"):
                version = json.loads(item.read_text()).get("version")
                if version != lock[key].get("version"):
                    raise ValueError("dependency version differs from lock: " + key)
                found[key] = version
    for package in ("typescript", "@types/node", "@types/react", "@types/pg", "eslint"):
        if (modules / package / "package.json").exists():
            raise ValueError("development dependency entered runtime")
    for package in (("fastify", "pg", "otpauth", "@simplewebauthn/server")
                    if role == "api" else ("next", "react", "react-dom", "server-only")):
        if not (modules / package / "package.json").exists():
            raise ValueError("required runtime dependency absent: " + package)
    return dict(sorted(found.items()))


IMAGE_INVENTORY = r"""
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const out={};
function visit(p){
 const s=fs.lstatSync(p); if(s.isSymbolicLink())throw Error("source symlink");
 if(s.isDirectory())for(const n of fs.readdirSync(p))visit(path.join(p,n));
 else if(s.isFile())out[p]=crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}
process.chdir("/opt/pinu");
for(const p of process.argv.slice(1))visit(p);
console.log(JSON.stringify(Object.fromEntries(Object.entries(out).sort(([a],[b])=>a<b?-1:a>b?1:0))));
"""
API_SMOKE = r"""
import assert from "node:assert/strict";
assert.equal(process.getuid(),1000);
for(const p of ["fastify","pg","otpauth","@simplewebauthn/server"])await import(p);
console.log(JSON.stringify({passed:true,uid:process.getuid(),node:process.version,
 dependencyImports:4,networkMode:"none",databaseConnected:false}));
"""


def run(args):
    repo = Path(args.repo).resolve()
    source = args.source
    source_paths = check_source(repo, source)
    output = Path(args.output).absolute()
    if output.exists() or output.is_symlink():
        raise ValueError("output must be a new directory")
    if output.resolve().is_relative_to(repo):
        raise ValueError("output must be outside source checkout")
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", args.base_id):
        raise ValueError("base-id must be an exact image ID")
    base = json.loads(capture(["docker", "image", "inspect", args.base_image]))[0]
    if base["Id"] != args.base_id:
        raise ValueError("cached base image does not match expected ID")
    node = capture(["node", "--version"]).decode().strip()
    npm = capture(["npm", "--version"]).decode().strip()
    expected = json.loads(git(repo, "show", source + ":package.json"))
    if not re.fullmatch(r"v24\.\d+\.\d+", node) or npm != expected["engines"]["npm"]:
        raise ValueError("builder Node/npm do not match the product toolchain")
    output.mkdir(parents=True)
    source_tree = git(repo, "rev-parse", source + "^{tree}").decode().strip()
    started = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat()
    manifest = {"schema": 1, "generation": GENERATION, "sourceCommit": source,
                "sourceTree": source_tree, "startedAt": started, "builder": {"node": node, "npm": npm},
                "baseImageId": args.base_id, "roles": {}, "deployed": False}
    json_file(output / "manifest.incomplete.json", manifest)
    step = "export-source"
    container = None

    def logged(command, name, cwd=None):
        nonlocal step
        step = name
        with (output / (name + ".log")).open("wb") as stream:
            subprocess.run(command, cwd=cwd, env=SAFE_ENV, stdout=stream,
                           stderr=subprocess.STDOUT, check=True)

    def runtime_options():
        return ["--pull=never", "--network", "none", "--read-only", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "--pids-limit", "128",
                "--cpus", "1", "--memory", "1g", "--tmpfs", "/tmp:rw,nosuid,size=96m"]

    try:
        build = output / "build"
        export_source(repo, source, build, output / "source.tar")
        original = inventory(build, INPUTS)
        json_file(output / "source-inputs.json", original)
        npm_ci = ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"]
        if args.offline:
            npm_ci.append("--offline")
        if args.npm_cache:
            npm_ci.extend(["--cache", str(Path(args.npm_cache).resolve())])
        logged(npm_ci, "builder-dependencies", build)
        logged(["npm", "run", "build:web"], "web-build", build)
        # Build tooling must not rewrite tracked inputs before packaging.
        if any(digest((build / p).read_bytes()) != value for p, value in original.items()):
            raise ValueError("builder modified committed source input")
        for role in ("web", "api"):
            root = output / role
            context = root / "context"
            context.mkdir(parents=True)
            for name in ("package.json", "package-lock.json", "apps/api/package.json", "apps/web/package.json"):
                dest = context / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(build / name, dest)
            logged(npm_ci + ["--omit=dev", "--workspace", "apps/" + role],
                   role + "-runtime-dependencies", context)
            if role == "api":
                for name in source_paths:
                    if name.startswith(("apps/api/", "packages/platform-contract/")):
                        dest = context / name
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copyfile(build / name, dest)
            else:
                shutil.copyfile(build / "apps/web/next.config.mjs", context / "apps/web/next.config.mjs")
                shutil.copytree(build / "apps/web/public", context / "apps/web/public")
                shutil.copytree(build / "apps/web/.next", context / "apps/web/.next",
                                ignore=shutil.ignore_patterns("cache", "diagnostics", "types", "trace", "trace-build"))
            dependency_inventory = dependencies(context, role)
            json_file(root / "dependencies.json", dependency_inventory)
            expected_inventory = inventory(context, RUNTIME_FILES[role])
            json_file(root / "context-files.json", expected_inventory)
            tag = "pinu-main-candidate-" + role + ":" + source[:12] + "-" + digest(str(output).encode())[:8]
            dockerfile = build / ("deploy/release/Dockerfile." + role)
            logged(["docker", "build", "--pull=false", "--network", "none",
                    "--build-arg", "RELEASE_BASE=" + args.base_image,
                    "--build-arg", "SOURCE_COMMIT=" + source,
                    "--iidfile", str(root / "image-id.txt"), "-f", str(dockerfile),
                    "-t", tag, str(context)], role + "-image-build")
            image_id = (root / "image-id.txt").read_text().strip()
            image = json.loads(capture(["docker", "image", "inspect", image_id]))[0]
            labels = image["Config"]["Labels"]
            if image["Config"]["User"] != "node" or labels["org.opencontainers.image.revision"] != source:
                raise ValueError("image identity/user does not match")
            if image["Config"].get("ExposedPorts") != {("4281/tcp" if role == "api" else "3281/tcp"): {}}:
                raise ValueError("image exposed port does not match release contract")
            if image["RootFS"]["Layers"][:len(base["RootFS"]["Layers"])] != base["RootFS"]["Layers"]:
                raise ValueError("image base does not match verified base layers")
            actual = json.loads(capture(["docker", "run", "--rm", *runtime_options(),
                                         "--entrypoint", "node", image_id, "--input-type=module",
                                         "-e", IMAGE_INVENTORY, *RUNTIME_FILES[role]]))
            json_file(root / "image-files.json", actual)
            if expected_inventory != actual:
                raise ValueError("image runtime files differ from staged inputs")
            if role == "api":
                smoke = json.loads(capture(["docker", "run", "--rm", *runtime_options(),
                                            "--entrypoint", "node", image_id,
                                            "--input-type=module", "-e", API_SMOKE]))
            else:
                container = "pinu-release-smoke-" + source[:12] + "-" + digest(str(output).encode())[:8]
                capture(["docker", "run", "-d", *runtime_options(), "--name", container,
                         "--label", "pinu.release-smoke=" + container, image_id])
                config = json.loads(capture(["docker", "inspect", container]))[0]
                if config["Mounts"] and any(m.get("Type") != "tmpfs" for m in config["Mounts"]):
                    raise ValueError("unexpected source mount in runtime smoke")
                if config["HostConfig"]["PortBindings"]:
                    raise ValueError("smoke must not publish ports")
                smoke_script = (build / "deploy/release/smoke-web.mjs").read_bytes()
                step = "web-runtime-smoke"
                result = subprocess.run(["docker", "exec", "-i", container, "node", "--input-type=module", "-"],
                                        input=smoke_script, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                        env=SAFE_ENV, check=False)
                (root / "smoke.stdout.log").write_bytes(result.stdout)
                (root / "smoke.stderr.log").write_bytes(result.stderr)
                if result.returncode:
                    runtime_log = subprocess.run(["docker", "logs", container], stdout=subprocess.PIPE,
                                                 stderr=subprocess.PIPE, env=SAFE_ENV)
                    (root / "runtime.log").write_bytes(runtime_log.stdout + runtime_log.stderr)
                    raise subprocess.CalledProcessError(result.returncode, "web-runtime-smoke")
                smoke = json.loads(result.stdout)
                capture(["docker", "rm", "-f", container])
                container = None
            json_file(root / "smoke.json", smoke)
            record = {"tag": tag, "imageId": image_id, "sourceCommit": source,
                      "runtimeFiles": len(actual), "runtimeInventorySha256": digest((root / "image-files.json").read_bytes()),
                      "dependencyPackages": len(dependency_inventory), "smoke": smoke}
            if args.archive:
                step = role + "-archive"
                archive = root / "image.tar.gz"
                with archive.open("wb") as stream:
                    process = subprocess.Popen(["docker", "save", image_id], stdout=subprocess.PIPE,
                                               stderr=subprocess.PIPE, env=SAFE_ENV)
                    with gzip.GzipFile(filename="", mode="wb", fileobj=stream, mtime=0, compresslevel=1) as compressed:
                        shutil.copyfileobj(process.stdout, compressed, length=1024 * 1024)
                    process.stdout.close()
                    if process.wait() != 0:
                        raise ValueError("docker image export failed")
                h = hashlib.sha256()
                with archive.open("rb") as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        h.update(chunk)
                record["archive"] = {"path": str(archive), "bytes": archive.stat().st_size, "sha256": h.hexdigest()}
            manifest["roles"][role] = record
        manifest["finishedAt"] = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat()
        manifest["sourceInputFiles"] = len(source_paths)
        manifest["sourceInputsSha256"] = digest((output / "source-inputs.json").read_bytes())
        manifest["limitations"] = [
            "Web runtime smoke has no upstream and verifies anonymous/error boundaries.",
            "API smoke imports runtime dependencies; a database-backed API run is a separate required gate.",
            "No public routing, service deployment, database migration or credentials were changed.",
            "Pinned base reuse is not a claim of a new vulnerability scan."
        ]
        json_file(output / "manifest.json", manifest)
        print(json.dumps({"passed": True, "sourceCommit": source, "manifest": str(output / "manifest.json"),
                          "images": {role: row["imageId"] for role, row in manifest["roles"].items()}}))
    except Exception as exc:
        json_file(output / "failure.json", {"step": step, "errorType": type(exc).__name__,
                                          "sourceCommit": source, "outputPreserved": True})
        raise
    finally:
        if container:
            try:
                config = json.loads(capture(["docker", "inspect", container]))[0]
                if config["Config"]["Labels"].get("pinu.release-smoke") == container:
                    capture(["docker", "rm", "-f", container])
            except subprocess.CalledProcessError:
                pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--base-image", required=True)
    parser.add_argument("--base-id", required=True)
    parser.add_argument("--npm-cache")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--archive", action="store_true")
    options = parser.parse_args()
    try:
        run(options)
    except Exception as exc:
        print(json.dumps({"passed": False, "errorType": type(exc).__name__, "message": str(exc)
                          if isinstance(exc, ValueError) else "step failed; inspect retained output logs"}), file=sys.stderr)
        sys.exit(1)
