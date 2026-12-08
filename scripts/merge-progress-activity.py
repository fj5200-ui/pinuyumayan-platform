#!/usr/bin/env python3
"""Combine W1's legacy export with current committed MAIN activity receipts."""

import datetime as dt
import json
import pathlib
import sys

from progress_receipts import GENERATION, git, load_unique_json, parse_timestamp, read_git_receipts


def merge(repo, legacy, now):
    head = git(repo, "rev-parse", "HEAD").decode().strip()
    if git(repo, "status", "--porcelain"):
        raise ValueError("uncommitted changes in the source checkout")
    if legacy.get("schema") != 1 or legacy.get("generation") != GENERATION or legacy.get("headCommit") != head[:12]:
        raise ValueError("legacy activity did not come from this source and generation")
    checked = parse_timestamp(legacy.get("checkedAt"))
    if not now - dt.timedelta(minutes=20) <= checked <= now + dt.timedelta(minutes=5):
        raise ValueError("legacy activity export is stale")
    existing = legacy.get("receipts")
    if not isinstance(existing, list):
        raise ValueError("invalid legacy receipt list")
    by_id = {row["receiptId"]: row for row in existing}
    current = read_git_receipts(repo, head, now)
    if len(by_id) != len(existing) or by_id.keys() & current.keys():
        raise ValueError("duplicate activity receipt")
    rows = existing + [receipt["activity"] for receipt in current.values()]
    if len(rows) > 1000:
        raise ValueError("too many activity receipts")
    rows.sort(key=lambda row: parse_timestamp(row["verifiedAt"]), reverse=True)
    return {
        **legacy,
        "receipts": rows,
        "latestReceiptAt": rows[0]["verifiedAt"] if rows else None,
    }


if __name__ == "__main__":
    repo = pathlib.Path(__file__).resolve().parents[1]
    legacy = load_unique_json(sys.stdin.read())
    result = merge(repo, legacy, dt.datetime.now(dt.timezone.utc))
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
