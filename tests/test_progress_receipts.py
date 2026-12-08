"""Focused regressions for progress counting and the Git-to-L1 activity adapter."""

import datetime as dt
import hashlib
import json
import pathlib
import shutil
import subprocess
import tempfile
import unittest


REPO = pathlib.Path(__file__).resolve().parents[1]
GENERATION = "rebuild-20261206-1820"
SHELL = "MAIN-V29-SHELL-20261207-R28"
SOURCE = "MAIN-V29-SOURCE-AUDIT-20261207-R28"
ACTIVITY = "MAIN-V29-SEARCH-20261207-R27"
ACCEPTANCE = "MAIN-V29-ACCEPTANCE-20261207-R28"
LEGACY = "MAIN-V29-SHELL-20261207-R02"
EVIDENCE = "docs/verification/fixture/source-audit.json"


class ProgressReceiptTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = pathlib.Path(work.name)
        for rel in (
            "scripts/build-progress-manifest.py", "scripts/merge-progress-activity.py", "scripts/progress_receipts.py",
            "docs/progress/rebuild-scope-v1.json", "docs/design-v29/routes.json",
        ):
            dest = self.root / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(REPO / rel, dest)
        self.scope = json.loads((self.root / "docs/progress/rebuild-scope-v1.json").read_text())
        # Each test supplies its own approvals for these existing scope items.
        self.scope["work"]["2"][1] = self.scope["work"]["2"][1][:1]
        self.scope["work"]["26"][2] = self.scope["work"]["26"][2][:1]
        self.scope.pop("acceptedScopeItems", None)
        self.write("docs/progress/rebuild-scope-v1.json", self.scope)
        # The test repository has no access to operational legacy receipts.
        script = self.root / "scripts/build-progress-manifest.py"
        script.write_text(script.read_text().replace("/srv/pinuyumayan-integration-handoff", str(self.root / "legacy")))
        (self.root / ".gitignore").write_text("__pycache__/\n")
        self.git("init", "-q")
        self.git("config", "user.name", "Progress Fixture")
        self.git("config", "user.email", "progress-fixture@example.invalid")
        self.write(EVIDENCE, {"fixture": "verified development behavior"})
        self.evidence = self.commit("Add deterministic test evidence")
        self.digest = hashlib.sha256((self.root / EVIDENCE).read_bytes()).hexdigest()

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.root), *args], text=True).strip()

    def commit(self, message):
        self.git("add", ".")
        self.git("commit", "-qm", message)
        return self.git("rev-parse", "HEAD")

    def write(self, rel, body):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(body, ensure_ascii=False) + "\n")

    def receipt(self, rid, work_items, **overrides):
        body = {
            "schema": 1, "generation": GENERATION, "receiptId": rid,
            "verifiedAt": "2026-12-07T12:00:00+08:00", "sourceCommit": self.evidence,
            "evidenceCommit": self.evidence, "completedWorkItems": work_items,
            "evidenceFiles": {EVIDENCE: self.digest}, "testCounts": {"browserPassed": 2, "browserTotal": 2},
        }
        body.update(overrides)
        self.write("docs/progress/receipts/" + rid + ".json", body)

    def script(self, script, body=None):
        return subprocess.run(["python3", str(self.root / "scripts" / script)], text=True, capture_output=True,
                              input=None if body is None else json.dumps(body), check=False)

    def legacy_activity(self, rid=LEGACY):
        return {
            "schema": 1, "generation": GENERATION, "checkedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
            "headCommit": self.git("rev-parse", "HEAD")[:12], "headAt": "2026-12-07T15:00:00+08:00",
            "receipts": [{"receiptId": rid, "verifiedAt": "2026-12-07T11:00:00+08:00"}], "rejectedCount": 0,
        }

    def test_approved_records_count_without_reweighting_partial_activity(self):
        self.scope["work"]["2"][1].append(SHELL)
        self.scope["work"]["26"][2].append(SOURCE)
        self.write("docs/progress/rebuild-scope-v1.json", self.scope)
        self.receipt(SHELL, ["eng-02-02"])
        self.receipt(SOURCE, ["eng-26-03"])
        self.receipt(ACTIVITY, [])
        self.commit("Record MAIN's two approvals and partial evidence")
        result = self.script("build-progress-manifest.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = [row for module in json.loads(result.stdout)["modules"] for row in module["items"]]
        self.assertEqual(len(rows), 570)
        self.assertEqual(sum(row["weight"] for row in rows), 1110)
        self.assertEqual({row["id"] for row in rows if row["status"] == "completed"}, {"eng-02-02", "eng-26-03"})

        activity = self.script("merge-progress-activity.py", self.legacy_activity())
        self.assertEqual(activity.returncode, 0, activity.stderr)
        receipts = json.loads(activity.stdout)["receipts"]
        self.assertEqual({row["receiptId"] for row in receipts}, {LEGACY, SHELL, SOURCE, ACTIVITY})
        partial = next(row for row in receipts if row["receiptId"] == ACTIVITY)
        self.assertEqual(partial["status"], "partial_validation")
        self.assertEqual(partial["evidenceVerified"], 1)

    def test_digest_mismatch_stops_generation(self):
        self.receipt(ACTIVITY, [], evidenceFiles={EVIDENCE: "0" * 64})
        self.commit("Introduce mismatched evidence")
        result = self.script("build-progress-manifest.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("evidence digest mismatch", result.stderr)

    def test_receipt_cannot_award_an_unapproved_work_item(self):
        self.receipt(SHELL, ["eng-02-02"])
        self.commit("Receipt with no formal scope assignment")
        result = self.script("build-progress-manifest.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("matching approved scope entry", result.stderr)

    def test_exact_approvals_count_existing_non_engineering_rows(self):
        rows = ["plan-01-01", "view-web-home", "PAI-V2-01"]
        self.scope["acceptedScopeItems"] = dict.fromkeys(rows, ACCEPTANCE)
        self.write("docs/progress/rebuild-scope-v1.json", self.scope)
        self.receipt(ACCEPTANCE, rows)
        self.commit("Approve three known non-engineering items with exact evidence")
        result = self.script("build-progress-manifest.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        modules = json.loads(result.stdout)["modules"]
        items = [item for module in modules for item in module["items"]]
        self.assertEqual(sum(item["weight"] for item in items), 1110)
        self.assertEqual({item["id"] for item in items if item["status"] == "completed"}, set(rows))
        plan_group = next(item for item in items if item["id"] == rows[0])
        self.assertEqual(plan_group["weight"], self.scope["sourceRows"][0][2][0][1])

    def test_non_engineering_approval_rejects_unknown_or_uncovered_rows(self):
        for item_id, declared, error in (
            ("view-unknown-fixture", ["view-unknown-fixture"], "unknown non-engineering scope item"),
            ("view-web-home", ["PAI-V2-01"], "does not cover view-web-home"),
        ):
            with self.subTest(item_id=item_id):
                self.scope["acceptedScopeItems"] = {item_id: ACCEPTANCE}
                self.write("docs/progress/rebuild-scope-v1.json", self.scope)
                self.receipt(ACCEPTANCE, declared)
                self.commit("Attempt unsupported non-engineering approval")
                result = self.script("build-progress-manifest.py")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(error, result.stderr)

    def test_duplicate_scope_approval_key_is_rejected(self):
        path = self.root / "docs/progress/rebuild-scope-v1.json"
        path.write_text(path.read_text().rstrip().removesuffix("}")
                        + ', "acceptedScopeItems":{"view-web-home":"first","view-web-home":"second"}}')
        self.commit("Reject shadowed approval keys")
        result = self.script("build-progress-manifest.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("duplicate JSON key", result.stderr)

    def test_legacy_export_rejects_duplicate_json_keys(self):
        legacy = json.dumps(self.legacy_activity())
        for raw in (
            legacy.replace('"schema": 1', '"schema": 2, "schema": 1', 1),
            legacy.replace('"receiptId":', '"receiptId": "shadowed", "receiptId":', 1),
        ):
            with self.subTest(raw=raw):
                self.assertNotEqual(raw, legacy)
                result = subprocess.run(
                    ["python3", str(self.root / "scripts" / "merge-progress-activity.py")],
                    input=raw, text=True, capture_output=True, check=False,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("duplicate JSON key", result.stderr)

    def test_duplicate_activity_id_is_rejected(self):
        self.receipt(ACTIVITY, [])
        self.commit("Add a Git activity receipt")
        result = self.script("merge-progress-activity.py", self.legacy_activity(ACTIVITY))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("duplicate activity receipt", result.stderr)


if __name__ == "__main__":
    unittest.main()
