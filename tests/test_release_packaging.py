import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import types
import unittest

SPEC = importlib.util.spec_from_file_location("package_release", Path(__file__).resolve().parents[1] / "scripts/package-release.py")
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


class ReleaseSourceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="pinu-release-source-")
        self.root = Path(self.temp.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.git("init", "-q")
        for name in ("package.json", "package-lock.json", "apps/web/package.json",
                     "apps/api/package.json", "deploy/release/Dockerfile.web",
                     "deploy/release/Dockerfile.api", "deploy/release/smoke-web.mjs",
                     "packages/platform-contract/status.ts", "packages/pds-foundation/tokens.css", "docs/design-v29/routes.json"):
            p = self.repo / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text("{}\n" if name.endswith(".json") else "fixture\n")
        self.commit()

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args], stderr=subprocess.PIPE)

    def commit(self):
        self.git("add", ".")
        self.git("-c", "user.name=Release Test", "-c", "user.email=release-test@example.invalid",
                 "commit", "-qm", "isolated test input")
        self.source = self.git("rev-parse", "HEAD").decode().strip()

    def test_archive_uses_exact_commit_and_excludes_untracked_runtime_secret(self):
        (self.repo / "apps/web/.env.local").write_text("ISOLATED_SENTINEL=not_a_real_secret\n")
        (self.repo / "apps/api/package.json").write_text('{"changed":true}\n')
        output = self.root / "archive"
        release.export_source(self.repo, self.source, output, self.root / "source.tar")
        self.assertFalse((output / "apps/web/.env.local").exists())
        self.assertEqual((output / "packages/pds-foundation/tokens.css").read_text(), "fixture\n")
        self.assertEqual((output / "apps/api/package.json").read_text(), "{}\n")
        self.assertEqual((output / "docs/design-v29/routes.json").read_text(), "{}\n")

    def test_tracked_environment_file_is_rejected(self):
        (self.repo / "apps/web/.env.local").write_text("isolated fixture\n")
        self.commit()
        with self.assertRaisesRegex(ValueError, "credential/backup"):
            release.check_source(self.repo, self.source)

    def test_tracked_package_manager_credentials_are_rejected(self):
        (self.repo / "apps/web/.npmrc").write_text("isolated fixture\n")
        self.commit()
        with self.assertRaisesRegex(ValueError, "credential/backup"):
            release.check_source(self.repo, self.source)

    def test_tracked_source_symlink_is_rejected(self):
        (self.repo / "apps/api/link").symlink_to(self.root / "outside")
        self.commit()
        with self.assertRaisesRegex(ValueError, "symlinks"):
            release.check_source(self.repo, self.source)

    def test_missing_required_runtime_manifest_is_rejected(self):
        (self.repo / "apps/api/package.json").unlink()
        self.commit()
        with self.assertRaisesRegex(ValueError, "incomplete"):
            release.check_source(self.repo, self.source)

    def test_existing_output_is_preserved_before_docker_execution(self):
        output = self.root / "existing"
        output.mkdir()
        marker = output / "keep.txt"
        marker.write_text("preserve existing work")
        args = types.SimpleNamespace(repo=str(self.repo), source=self.source, output=str(output))
        with self.assertRaisesRegex(ValueError, "new directory"):
            release.run(args)
        self.assertEqual(marker.read_text(), "preserve existing work")


class ReleaseRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="pinu-release-runtime-")
        self.root = Path(self.temp.name)
        self.lock = {"packages": {}}
        for name in ("fastify", "pg", "otpauth", "@simplewebauthn/server"):
            self.package(name, "1.0.0")
        self.write_lock()

    def tearDown(self):
        self.temp.cleanup()

    def package(self, name, version, locked=None):
        p = self.root / "node_modules" / name / "package.json"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"name": name, "version": version}))
        self.lock["packages"][p.parent.relative_to(self.root).as_posix()] = {"version": locked or version}

    def write_lock(self):
        (self.root / "package-lock.json").write_text(json.dumps(self.lock))

    def test_production_inventory_includes_new_passkey_dependency(self):
        result = release.dependencies(self.root, "api")
        self.assertIn("node_modules/@simplewebauthn/server", result)
        self.assertEqual(len(result), 4)

    def test_dependency_version_mismatch_is_rejected(self):
        self.package("pg", "2.0.0", locked="1.0.0")
        self.write_lock()
        with self.assertRaisesRegex(ValueError, "differs from lock"):
            release.dependencies(self.root, "api")

    def test_development_dependency_is_rejected(self):
        self.package("typescript", "1.0.0")
        self.write_lock()
        with self.assertRaisesRegex(ValueError, "development dependency"):
            release.dependencies(self.root, "api")

    def test_dependency_link_cannot_escape_context(self):
        (self.root / "node_modules/escape").symlink_to("/outside-pinu-fixture")
        with self.assertRaisesRegex(ValueError, "escapes context"):
            release.dependencies(self.root, "api")

    def test_runtime_source_inventory_rejects_symlink(self):
        (self.root / "link").symlink_to(self.root / "package-lock.json")
        with self.assertRaisesRegex(ValueError, "source symlink"):
            release.inventory(self.root, ("link",))


if __name__ == "__main__":
    unittest.main()
