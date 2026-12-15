from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from Evtx.Nodes import BinaryTypeNode, BooleanTypeNode, FiletimeTypeNode, Hex32TypeNode, Hex64TypeNode

from compare_windows import decode_wstring_array, FIXTURE_SHA256, NS, compare, comparison_gate, windows_style_variant_xml, format_filetime, timestamp, write_capture


class ComparisonTests(unittest.TestCase):
    def test_raw_filetime_diagnostic_does_not_relax_xml_timestamp_gate(self):
        left = dict(record=1, event=2, provider=("Test", ""), timestamp=100, payload=())
        right = dict(left, timestamp=111, native_header_time=100)
        result = compare([left], [right])
        self.assertEqual(result["field_mismatches"]["timestamp"], 1)
        self.assertEqual(result["timestamp_diagnostics"]["windows_xml_equals_raw_header"], 1)
        self.assertEqual(result["timestamp_diagnostics"]["python_xml_equals_raw_header"], 0)
        self.assertEqual(result["windows_minus_python_xml_100ns"], {-11: 1})

    def test_attribute_diagnostic_does_not_ignore_strict_payload_difference(self):
        row = dict(record=1, event=2, provider=("Test", ""), timestamp=100)
        left = dict(row, payload=(("Data", (), "value", ()),))
        right = dict(row, native_header_time=100, payload=(("Data", (("Name", ""),), "value", ()),))
        result = compare([left], [right])
        self.assertEqual(result["field_mismatches"]["payload"], 1)
        self.assertEqual(result["payload_diagnostics"]["equal_without_attributes"], 1)

    def test_timestamp_precision_survives_different_utc_spellings(self):
        self.assertEqual(timestamp("2012-03-14 04:17:43.354563+00:00") + 1,
                         timestamp("2012-03-14T04:17:43.3545631Z"))

    def test_explicit_binary_encodings_can_match_without_relaxing_xml_gate(self):
        row = dict(record=1, event=2, provider=("Test", ""), timestamp=100)
        left = dict(row, payload=((NS + "Binary", (), "0011FF", ()),))
        right = dict(row, native_header_time=100, payload=((NS + "Binary", (), "ABH/", ()),))
        result = compare([left], [right])
        self.assertEqual(result["field_mismatches"]["payload"], 1)
        self.assertEqual(result["payload_diagnostics"]["exact_bytes_equal_for_explicit_binary_fields"], 1)
        wrong = dict(right, payload=((NS + "Binary", (), "ABH+", ()),))
        self.assertEqual(compare([left], [wrong])["payload_diagnostics"][
            "exact_bytes_equal_for_explicit_binary_fields"], 0)
        for tag in ("Data", "Text"):
            a = dict(left, payload=((NS + tag, (), "0011FF", ()),))
            b = dict(right, payload=((NS + tag, (), "ABH/", ()),))
            self.assertEqual(compare([a], [b])["payload_diagnostics"][
                "exact_bytes_equal_for_explicit_binary_fields"], 0)

    def test_native_filetime_formats_all_seven_fraction_digits(self):
        original = "2012-03-14T04:17:43.3545631Z"
        self.assertEqual(format_filetime(timestamp(original)), original)
        self.assertEqual(format_filetime(0), "1601-01-01T00:00:00.0000000Z")

    def test_exact_renderer_reads_native_ticks_and_restores_reader(self):
        original_renderer = FiletimeTypeNode.string
        node = Mock()
        node.unpack_qword.return_value = timestamp("2012-03-14T04:17:43.3545631Z")
        record = Mock()
        record.xml.side_effect = lambda: FiletimeTypeNode.string(node)

        self.assertEqual(windows_style_variant_xml(record), "2012-03-14T04:17:43.3545631Z")
        node.unpack_qword.assert_called_once_with(0)
        self.assertIs(FiletimeTypeNode.string, original_renderer)

    def test_typed_variants_use_original_values_without_rewriting_ordinary_text(self):
        node = Mock()
        node.int32.return_value = -1
        node.binary.return_value = b"\x00\xff"
        node.hex.return_value = b"\x01\x02\x00\x00"
        record = Mock()
        record.xml.side_effect = lambda: (
            BooleanTypeNode.string(node), BinaryTypeNode.string(node),
            Hex32TypeNode.string(node), Hex64TypeNode.string(node), "False",
        )
        self.assertEqual(windows_style_variant_xml(record), ("true", "00FF", "0x201", "0x201", "False"))
        node.int32.return_value = 0
        self.assertEqual(windows_style_variant_xml(record)[0], "false")

    def test_utf16_arrays_preserve_empty_items_and_non_ascii(self):
        self.assertEqual(decode_wstring_array("\0日本\0😀\0\0".encode("utf-16-le")), ("", "日本", "😀", ""))
        self.assertEqual(decode_wstring_array(b""), ())
        for invalid in (b"x", "unterminated".encode("utf-16-le")):
            with self.assertRaises(ValueError):
                decode_wstring_array(invalid)

    def test_capture_manifest_binds_revision_and_artifact_bytes(self):
        with TemporaryDirectory() as root:
            target = Path(root) / "capture"
            fixture = {"comparison.json": b"{}"}
            revision = "a" * 40
            write_capture(target, revision, fixture)
            manifest = json.loads((target / "manifest.json").read_text())
            self.assertEqual(manifest["revision"], revision)
            self.assertEqual(manifest["fixture_sha256"], FIXTURE_SHA256)
            self.assertEqual(manifest["files"]["comparison.json"], {
                "sha256": sha256(fixture["comparison.json"]).hexdigest(), "size": 2})
            with self.assertRaises(FileExistsError):
                write_capture(target, revision, fixture)
            with self.assertRaisesRegex(ValueError, "full Git commit"):
                write_capture(Path(root) / "invalid", "abc", fixture)

    def test_residual_records_separate_text_and_structure_and_keep_strict_counts(self):
        row = dict(event=7, provider=("Test", ""), timestamp=100)
        text = dict(row, record=1, payload=(("Data", (), "left", ()),))
        structure = dict(row, record=2, payload=(("Data", (), "left", ()),))
        reference = [
            dict(text, native_header_time=100, payload=(("Data", (), "right", ()),)),
            dict(structure, native_header_time=100, payload=(("Other", (), "left", ()),)),
        ]
        report = compare([structure, text], reference)
        self.assertEqual(report["field_mismatches"]["payload"], 2)
        self.assertEqual(report["unresolved_payload_records"], [
            {"record": 1, "event_id": 7, "kind": "text_only"},
            {"record": 2, "event_id": 7, "kind": "structure_or_attributes"},
        ])

    def test_gate_rejects_empty_or_duplicate_reference(self):
        row = dict(record=1, event=2, provider=("Test", ""), timestamp=100, payload=(), native_header_time=100)
        self.assertFalse(comparison_gate(compare([], [])))
        self.assertFalse(comparison_gate(compare([row, row], [row, row])))
        self.assertFalse(comparison_gate(compare([row], [])))

    def test_gate_rejects_equal_xml_that_disagrees_with_native_header(self):
        row = dict(record=1, event=2, provider=("Test", ""), timestamp=100, payload=(), native_header_time=100)
        self.assertTrue(comparison_gate(compare([row], [row])))
        wrong_header = dict(row, native_header_time=101)
        self.assertFalse(comparison_gate(compare([row], [wrong_header])))
        wrong_time = dict(row, timestamp=101)
        self.assertFalse(comparison_gate(compare([row], [wrong_time])))

    def test_semantic_match_does_not_clear_strict_payload_mismatch(self):
        row = dict(record=1, event=2, provider=("Test", ""), timestamp=100, native_header_time=100,
                   payload=((NS + "Data", (), "value", ()),))
        other = dict(row, payload=((NS + "Data", (), "different", ()),))
        self.assertFalse(comparison_gate(compare([row], [other])))
        self.assertTrue(comparison_gate(compare([row], [row])))
