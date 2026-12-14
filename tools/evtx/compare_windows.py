"""Compare public EVTX fixture records against the independent Windows reader."""
from base64 import b64decode, b64encode
from binascii import Error as EncodingError
from collections import Counter
from datetime import datetime, timezone
from hashlib import file_digest
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
from time import perf_counter
from xml.etree import ElementTree as ET

from Evtx.Evtx import Evtx
from inspect_headers import extract_projection

NS = "{http://schemas.microsoft.com/win/2004/08/events/event}"
FIXTURE_SHA256 = "ccb83cfefc9038017224cd97b800b66e248fe14529649ddf47907e5a2021449e"


def node_payload(node):
    text = node.text or ""
    return (node.tag, tuple(sorted(node.attrib.items())), "" if len(node) and not text.strip() else text,
            tuple(node_payload(child) for child in node))


def timestamp(value):
    # Both readers emit UTC values. Preserve 100-ns precision for the XML comparison.
    match = re.fullmatch(r"(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d)(?:\.(\d{1,7}))?(?:Z|\+00:00)", value)
    if not match:
        raise ValueError("Unexpected event XML timestamp")
    epoch = datetime(1601, 1, 1, tzinfo=timezone.utc)
    delta = datetime.fromisoformat(match[1] + "+00:00") - epoch
    return (delta.days * 86400 + delta.seconds) * 10_000_000 + int((match[2] or "").ljust(7, "0"))


def event_row(event):
    system = event.find(NS + "System")
    provider = system.find(NS + "Provider")
    event_time = system.find(NS + "TimeCreated")
    return {
        "record": int(system.findtext(NS + "EventRecordID")),
        "event": int(system.findtext(NS + "EventID")),
        "provider": (provider.get("Name"), (provider.get("Guid") or "").lower()),
        "timestamp": timestamp(event_time.attrib["SystemTime"]),
        "payload": tuple(node_payload(child) for child in event
                         if child.tag in (NS + "EventData", NS + "UserData")),
    }


def payload_view(nodes, *, attributes=True, text=True, local_names=False, spacing=False):
    def walk(node):
        tag, attrs, value, children = node
        if local_names:
            tag = tag.rsplit("}", 1)[-1]
        if spacing:
            value = " ".join(value.split())
        return (tag, attrs if attributes else (), value if text else "",
                tuple(walk(child) for child in children))
    return tuple(walk(node) for node in nodes)


def binary_text_matches(windows, python):
    # Compare only the schema's explicit Binary element. Generic Data values
    # can be user text and must not be guessed to be encodings.
    if not windows or not re.fullmatch(r"(?:[0-9A-Fa-f]{2})+", windows):
        return False
    try:
        decoded = b64decode(python, validate=True)
    except (ValueError, EncodingError):
        return False
    return b64encode(decoded).decode("ascii") == python and bytes.fromhex(windows) == decoded


def binary_only_equivalent(windows, python):
    if len(windows) != len(python):
        return False
    for left, right in zip(windows, python, strict=True):
        tag, attrs, value, children = left
        other_tag, other_attrs, other_value, other_children = right
        if (tag, attrs) != (other_tag, other_attrs):
            return False
        if value != other_value and (
            tag != NS + "Binary" or children or other_children
            or not binary_text_matches(value, other_value)
        ):
            return False
        if not binary_only_equivalent(children, other_children):
            return False
    return True


def discrepancy_diagnostics(pairs):
    payload = Counter()
    timing = Counter()
    signed_deltas = Counter()
    for windows, python in pairs:
        left, right = windows["payload"], python["payload"]
        if left != right:
            options = {
                "equal_without_attributes": {"attributes": False},
                "equal_without_text": {"text": False},
                "equal_without_namespace": {"local_names": True},
                "equal_after_whitespace_collapse": {"spacing": True},
                "same_element_structure": {"attributes": False, "text": False},
            }
            for label, settings in options.items():
                payload[label] += payload_view(left, **settings) == payload_view(right, **settings)
            payload["exact_bytes_equal_for_explicit_binary_fields"] += binary_only_equivalent(left, right)
            if bool(left) != bool(right):
                payload["payload_present_in_one_reader_only"] += 1
        w, p, header = windows["timestamp"], python["timestamp"], python["native_header_time"]
        signed_deltas[w - p] += 1
        timing["windows_xml_equals_raw_header"] += w == header
        timing["python_xml_equals_raw_header"] += p == header
        timing["windows_xml_within_one_microsecond_of_header"] += abs(w - header) <= 10
        timing["python_xml_within_one_microsecond_of_header"] += abs(p - header) <= 10
    return dict(payload_diagnostics=dict(payload),
                timestamp_diagnostics=dict(timing),
                windows_minus_python_xml_100ns=dict(sorted(signed_deltas.items())))


def compare(independent, reference):
    lhs = Counter(row["record"] for row in independent)
    rhs = Counter(row["record"] for row in reference)
    mismatch = {}
    max_delta = None
    diagnostics = {}
    if lhs == rhs and all(count == 1 for count in lhs.values()):
        by_record = {row["record"]: row for row in reference}
        mismatch = {key: sum(row[key] != by_record[row["record"]][key] for row in independent)
                    for key in ("event", "provider", "payload")}
        deltas = [abs(row["timestamp"] - by_record[row["record"]]["timestamp"])
                  for row in independent]
        max_delta = max(deltas, default=None)
        mismatch["timestamp"] = sum(value > 10 for value in deltas)
        diagnostics = discrepancy_diagnostics((row, by_record[row["record"]]) for row in independent)
    return dict(windows_records=len(independent), python_records=len(reference),
                missing_from_windows=sum((rhs - lhs).values()),
                missing_from_python=sum((lhs - rhs).values()),
                duplicate_windows_records=sum(count - 1 for count in lhs.values()),
                duplicate_python_records=sum(count - 1 for count in rhs.values()),
                max_timestamp_delta_100ns=max_delta, field_mismatches=mismatch, **diagnostics)


def main(path):
    with path.open("rb") as fixture:
        if file_digest(fixture, "sha256").hexdigest() != FIXTURE_SHA256:
            raise ValueError("Public fixture digest mismatch")
        fixture.seek(0)
        source_bytes = fixture.read()
    start = perf_counter()
    projected = []
    with Evtx(str(path)) as source:
        reference = []
        for record in source.records():
            xml = record.xml()
            row = event_row(ET.fromstring(xml))
            row["native_header_time"] = struct.unpack_from("<Q", source_bytes, record.offset() + 16)[0]
            reference.append(row)
            projected.append((record.record_num(), extract_projection(xml, set())["event_id"]))
    python_ms = round((perf_counter() - start) * 1000, 2)
    start = perf_counter()
    command = Path(__file__).with_name("windows_event_xml.ps1")
    output = subprocess.check_output(
        ["pwsh", "-NoProfile", "-NonInteractive", "-File", str(command), str(path)],
        timeout=60,
    )
    independent = [event_row(ET.fromstring(b64decode(line, validate=True))) for line in output.splitlines()
                   if line.strip()]
    result = compare(independent, reference)
    with path.open("rb") as fixture:
        if file_digest(fixture, "sha256").hexdigest() != FIXTURE_SHA256:
            raise ValueError("Public fixture changed during comparison")
    product_agrees = projected == [(r["record"], r["event"]) for r in reference]
    print(json.dumps(dict(result, product_projection_agrees=product_agrees,
                          python_ms=python_ms, windows_ms=round((perf_counter() - start) * 1000, 2)),
                     indent=2))
    # The public fixture can be dirty. A decoder discrepancy is recorded as a failed gate.
    return 0 if product_agrees and result["field_mismatches"] and not any(
        result[field] for field in ("missing_from_windows", "missing_from_python",
                                    "duplicate_windows_records", "duplicate_python_records")
    ) and not any(result["field_mismatches"].values()) else 1


if __name__ == "__main__":
    raise SystemExit(main(Path(sys.argv[1]).resolve(strict=True)))
