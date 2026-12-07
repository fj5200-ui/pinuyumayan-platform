#!/usr/bin/env python3
"""Produce a read-only source provenance report for the official main branch."""

import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
import hashlib
import json
import re
import subprocess


ORIGIN = "https://github.com/fj5200-ui/pinuyumayan-platform.git"
SSH_ORIGIN = "git@github.com:fj5200-ui/pinuyumayan-platform.git"
GENERATION = "rebuild-20261206-1820"
SHA = re.compile(r"[0-9a-f]{40}")
KEY_MATERIAL = {
    "pem_private_key": re.compile(rb"(?m)^-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\r?$"),
    "github_classic_token": re.compile(rb"\bgh[pousr]_[a-zA-Z0-9]{36,255}\b"),
    "github_fine_grained_token": re.compile(rb"\bgithub_pat_[a-zA-Z0-9_]{32,255}\b"),
    "aws_access_key_id": re.compile(rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"),
    "stripe_live_secret": re.compile(rb"\bsk_live_[a-zA-Z0-9]{24,}\b"),
}
KEY_PATH = re.compile(r"(^|/)(?:\.env(?:\..+)?|\.ssh)(?:$|/)|\.(?:p12|pfx|pem|jks|key)$", re.I)
SOURCE_FILES = (
    "README.md",
    "package.json",
    "package-lock.json",
    "contracts/openapi.json",
    "docs/design-v29/source-lock.json",
    "docs/design-v29/routes.json",
    "docs/design-v29/components.json",
    "docs/progress/rebuild-scope-v1.json",
)


def git(*arguments, input_bytes=None):
    return subprocess.run(
        ["git", "--no-replace-objects", *arguments],
        input=input_bytes,
        capture_output=True,
        check=True,
    ).stdout


def official_tip():
    report = git("ls-remote", "--symref", "--exit-code", "origin", "HEAD", "refs/heads/main")
    lines = report.decode("ascii").splitlines()
    refs = dict(line.split("\t", 1)[::-1] for line in lines if not line.startswith("ref: "))
    if "ref: refs/heads/main\tHEAD" not in lines or refs.get("HEAD") != refs.get("refs/heads/main"):
        raise ValueError("The official default branch does not match refs/heads/main")
    return refs.get("refs/heads/main")


def inspect_reachable_blobs(commit):
    object_ids = git("rev-list", "--objects", "--no-object-names", commit)
    objects = git("cat-file", "--batch-check=%(objectname) %(objecttype)", input_bytes=object_ids)
    typed_objects = [row.split() for row in objects.splitlines()]
    object_types = Counter(kind.decode("ascii") for _, kind in typed_objects)
    blobs = [uid for uid, kind in typed_objects if kind == b"blob"]
    raw_objects = git("cat-file", "--batch", input_bytes=b"\n".join(blobs) + b"\n")
    cursor = 0
    findings = Counter()
    for uid in blobs:
        tail = raw_objects.index(b"\n", cursor)
        blob_id, object_type, size = raw_objects[cursor:tail].split()
        if blob_id != uid or object_type != b"blob":
            raise ValueError("Unexpected Git object in blob audit")
        start = tail + 1
        cursor = start + int(size) + 1
        if raw_objects[cursor - 1:cursor] != b"\n":
            raise ValueError("Incomplete Git object in blob audit")
        blob = raw_objects[start:cursor - 1]
        for name, pattern in KEY_MATERIAL.items():
            if pattern.search(blob):
                findings[name] += 1
    if cursor != len(raw_objects):
        raise ValueError("Git blob audit did not consume the full batch")
    return object_types, findings


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--source", required=True, help="Exact commit to verify on the official main branch")
    args.add_argument("--ancestor", action="append", default=[], help="Required earlier commit (repeatable)")
    options = args.parse_args()

    if not all(SHA.fullmatch(commit) for commit in (options.source, *options.ancestor)):
        raise ValueError("Use complete 40-character commit IDs")
    remote = git("remote", "get-url", "--all", "origin").decode("ascii").splitlines()
    if len(remote) != 1 or remote[0] not in (ORIGIN, SSH_ORIGIN):
        raise ValueError("Unexpected fetch remote for the official repository")
    if official_tip() != options.source:
        raise ValueError("Expected source commit differs from the official main branch")
    if git("rev-parse", "--is-shallow-repository").strip() != b"false":
        raise ValueError("Use full Git history for the source audit")

    git("fsck", "--strict", "--full", "--no-dangling", "--no-reflogs", options.source)
    for ancestor in options.ancestor:
        git("merge-base", "--is-ancestor", ancestor, options.source)

    paths = git("ls-tree", "-r", "--name-only", "-z", options.source).split(b"\0")[:-1]
    key_paths = sum(bool(KEY_PATH.search(path.decode("utf-8", "surrogateescape"))) for path in paths)
    objects, findings = inspect_reachable_blobs(options.source)
    source_artifacts = {}
    for path in SOURCE_FILES:
        blob = git("show", f"{options.source}:{path}")
        source_artifacts[path] = hashlib.sha256(blob).hexdigest()
        if path == "docs/design-v29/source-lock.json" and json.loads(blob)["generation"] != GENERATION:
            raise ValueError("Unexpected design generation in official source")

    if official_tip() != options.source:
        raise ValueError("Official main changed during the audit")

    print(json.dumps({
        "schema": 1,
        "generation": GENERATION,
        "verifiedAt": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "repository": ORIGIN,
        "defaultBranch": "main",
        "sourceCommit": options.source,
        "sourceTree": git("rev-parse", f"{options.source}^{{tree}}").decode("ascii").strip(),
        "earlierCommitsVerified": options.ancestor,
        "trackedFiles": len(paths),
        "reachableObjectsByType": dict(sorted(objects.items())),
        "gitFsckStrictPassed": True,
        "possibleKeyPathsOnTip": key_paths,
        "limitedCredentialPatternFindingsByRule": {name: findings[name] for name in KEY_MATERIAL},
        "sourceArtifactSha256": source_artifacts,
    }, indent=2, ensure_ascii=False))
    return int(bool(key_paths or findings))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as exc:
        raise SystemExit(f"Git source audit command failed: {exc.cmd[2]} (exit {exc.returncode})") from None
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
