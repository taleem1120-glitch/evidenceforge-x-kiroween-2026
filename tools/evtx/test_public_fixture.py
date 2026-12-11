"""Run against the pinned upstream fixture described in README.md."""
from hashlib import sha256
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
import unittest

from inspect_headers import inspect

FIXTURE_SHA256 = "ccb83cfefc9038017224cd97b800b66e248fe14529649ddf47907e5a2021449e"


class HeaderAcceptance(unittest.TestCase):
    def test_public_fixture(self):
        result = inspect(fixture)
        self.assertEqual(result["sha256"], FIXTURE_SHA256)
        self.assertEqual(len(result["records"]), 1601)
        self.assertTrue(result["file_dirty"])
        self.assertEqual(sha256(fixture.read_bytes()).hexdigest(), FIXTURE_SHA256)
        for entry in result["records"]:
            self.assertEqual(set(entry), {"record_number", "byte_offset", "timestamp_utc"})
        first = result["records"][0]
        with fixture.open("rb") as original:
            original.seek(first["byte_offset"])
            signature, _, number = struct.unpack("<IIQ", original.read(16))
        self.assertEqual(signature, 0x2A2A)
        self.assertEqual(number, first["record_number"])

    def test_tampering_and_truncation_have_no_partial_success(self):
        raw = fixture.read_bytes()
        with TemporaryDirectory() as directory:
            path = Path(directory) / "test.evtx"
            for invalid, failure in [
                (raw[:-1], "Partial EVTX chunk"),
                (b"BAD!" + raw[4:], "Invalid EVTX file signature"),
                (raw[:12] + bytes([raw[12] ^ 1]) + raw[13:], "Invalid EVTX header"),
                (raw[:5000] + bytes([raw[5000] ^ 1]) + raw[5001:], "Invalid EVTX chunk"),
            ]:
                path.write_bytes(invalid)
                with self.assertRaisesRegex(ValueError, failure):
                    inspect(path)


if __name__ == "__main__":
    fixture = Path(sys.argv.pop(1))
    unittest.main()
