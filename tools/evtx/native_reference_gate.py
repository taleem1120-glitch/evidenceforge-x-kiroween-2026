"""Strict acceptance for the native-rendered comparison of the pinned fixture."""
EXPECTED_RECORDS = 1601


def native_reference_passes(report):
    """Reject missing, malformed, or differing results; never relax the legacy gate."""
    if not isinstance(report, dict) or report.get('product_projection_agrees') is not True:
        return False
    native = report.get('native_rendered_comparison')
    if not isinstance(native, dict):
        return False

    def exact_int(mapping, key, expected):
        value = mapping.get(key)
        return type(value) is int and value == expected

    if not all(exact_int(native, key, EXPECTED_RECORDS) for key in ('windows_records', 'python_records')):
        return False
    zero_keys = ('missing_from_windows', 'missing_from_python', 'duplicate_windows_records',
                 'duplicate_python_records', 'max_timestamp_delta_100ns')
    if not all(exact_int(native, key, 0) for key in zero_keys):
        return False
    fields = native.get('field_mismatches')
    if not isinstance(fields, dict) or not all(exact_int(fields, key, 0) for key in ('event', 'provider', 'payload', 'timestamp')):
        return False
    if any(type(value) is not int or value != 0 for value in fields.values()):
        return False
    times = native.get('timestamp_diagnostics')
    if not isinstance(times, dict) or not all(exact_int(times, key, EXPECTED_RECORDS) for key in (
        'windows_xml_equals_raw_header', 'python_xml_equals_raw_header'
    )):
        return False
    return native.get('unresolved_payload_records') == []
