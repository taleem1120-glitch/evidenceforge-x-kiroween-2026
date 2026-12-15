import unittest
from native_reference_gate import native_reference_passes


def passing():
    return {'product_projection_agrees': True, 'native_rendered_comparison': {
        'windows_records': 1601, 'python_records': 1601, 'missing_from_windows': 0,
        'missing_from_python': 0, 'duplicate_windows_records': 0, 'duplicate_python_records': 0,
        'max_timestamp_delta_100ns': 0,
        'field_mismatches': dict(event=0, provider=0, payload=0, timestamp=0),
        'timestamp_diagnostics': dict(windows_xml_equals_raw_header=1601, python_xml_equals_raw_header=1601),
        'unresolved_payload_records': [],
    }}


class NativeReferenceGateTests(unittest.TestCase):
    def test_exact_match(self):
        self.assertTrue(native_reference_passes(passing()))

    def test_projection_required(self):
        for value in (False, None, 1, 'true'):
            report = passing(); report['product_projection_agrees'] = value
            self.assertFalse(native_reference_passes(report))

    def test_required_counts_and_delta(self):
        for key in ('windows_records', 'python_records', 'missing_from_windows', 'missing_from_python',
                    'duplicate_windows_records', 'duplicate_python_records', 'max_timestamp_delta_100ns'):
            for value in (None, 1, False, '0'):
                report = passing(); report['native_rendered_comparison'][key] = value
                self.assertFalse(native_reference_passes(report), key)
            report = passing(); del report['native_rendered_comparison'][key]
            self.assertFalse(native_reference_passes(report), key)

    def test_each_field_mismatch_and_missing_field(self):
        for key in ('event', 'provider', 'payload', 'timestamp'):
            for value in (1, None, False, '0'):
                report = passing(); report['native_rendered_comparison']['field_mismatches'][key] = value
                self.assertFalse(native_reference_passes(report), key)
            report = passing(); del report['native_rendered_comparison']['field_mismatches'][key]
            self.assertFalse(native_reference_passes(report), key)

    def test_native_header_counts_required(self):
        for key in ('windows_xml_equals_raw_header', 'python_xml_equals_raw_header'):
            report = passing(); report['native_rendered_comparison']['timestamp_diagnostics'][key] = 1600
            self.assertFalse(native_reference_passes(report))
            del report['native_rendered_comparison']['timestamp_diagnostics'][key]
            self.assertFalse(native_reference_passes(report))

    def test_unresolved_payload_and_unknown_mismatches(self):
        report = passing(); report['native_rendered_comparison']['unresolved_payload_records'] = [1]
        self.assertFalse(native_reference_passes(report))
        report = passing(); report['native_rendered_comparison']['field_mismatches']['future_field'] = 1
        self.assertFalse(native_reference_passes(report))

    def test_malformed_reports(self):
        for report in (None, [], {}, {'product_projection_agrees': True, 'native_rendered_comparison': []}):
            self.assertFalse(native_reference_passes(report))


if __name__ == '__main__':
    unittest.main()
