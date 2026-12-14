import unittest

from compare_windows import NS, compare, timestamp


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
