import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from verify_reference_capture import FILES, FIXTURE_SHA256, FIXTURE_SIZE, verify_capture

REVISION = "a" * 40


class CaptureIntegrityTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.manifest = {"revision": REVISION, "fixture_sha256": FIXTURE_SHA256,
                         "fixture_size": FIXTURE_SIZE, "files": {}}
        for name in FILES:
            data = name.encode()
            (self.root / name).write_bytes(data)
            self.manifest["files"][name] = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        self.save()

    def save(self):
        (self.root / "manifest.json").write_text(json.dumps(self.manifest), encoding="utf-8")

    def test_complete(self):
        result = verify_capture(self.root, REVISION)
        self.assertEqual(result["verified_files"], 6)
        self.assertEqual(result["verified_bytes"], sum(len(name) for name in FILES))

    def test_same_size_mutation(self):
        path = self.root / "comparison.json"
        path.write_bytes(b"x" * path.stat().st_size)
        with self.assertRaisesRegex(ValueError, "integrity mismatch"):
            verify_capture(self.root, REVISION)

    def test_truncated_file(self):
        (self.root / "comparison.json").write_bytes(b"")
        with self.assertRaises(ValueError):
            verify_capture(self.root, REVISION)

    def test_missing_file(self):
        (self.root / "comparison.json").unlink()
        with self.assertRaises(ValueError):
            verify_capture(self.root, REVISION)

    def test_unexpected_file(self):
        (self.root / "unexpected.txt").write_text("extra")
        with self.assertRaises(ValueError):
            verify_capture(self.root, REVISION)

    def test_wrong_revision(self):
        with self.assertRaises(ValueError):
            verify_capture(self.root, "b" * 40)

    def test_wrong_fixture(self):
        self.manifest["fixture_sha256"] = "0" * 64
        self.save()
        with self.assertRaises(ValueError):
            verify_capture(self.root, REVISION)

    def test_bad_size(self):
        for value in (-1, True, 32 * 1024 * 1024 + 1):
            self.manifest["files"]["comparison.json"]["size"] = value
            self.save()
            with self.assertRaises(ValueError):
                verify_capture(self.root, REVISION)

    def test_duplicate_manifest_key(self):
        path = self.root / "manifest.json"
        path.write_text(path.read_text().replace('{"revision":', '{"revision": null, "revision":', 1))
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            verify_capture(self.root, REVISION)

    def test_unexpected_manifest_path(self):
        self.manifest["files"]["../extra"] = self.manifest["files"]["comparison.json"]
        self.save()
        with self.assertRaises(ValueError):
            verify_capture(self.root, REVISION)


if __name__ == "__main__":
    unittest.main()
