"""Compare public EVTX fixture records against the independent Windows reader."""
import argparse
from base64 import b64decode, b64encode
from binascii import Error as EncodingError
from collections import Counter
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import struct
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch
from xml.etree import ElementTree as ET

from Evtx.Evtx import Evtx
from Evtx.Nodes import (
    BXmlTypeNode, BinaryTypeNode, BooleanTypeNode, CloseElementNode,
    CloseStartElementNode, ConditionalSubstitutionNode, FiletimeTypeNode,
    Hex32TypeNode, Hex64TypeNode, NullTypeNode, OpenStartElementNode,
    UnsignedDwordTypeNode, WstringArrayTypeNode,
)
from inspect_headers import extract_projection
from native_legacy_xml import render_verified_payload
from native_reference_gate import native_reference_passes

NS = "{http://schemas.microsoft.com/win/2004/08/events/event}"
FILETIME_EPOCH = datetime(1601, 1, 1, tzinfo=timezone.utc)
FIXTURE_SIZE = 1_118_208
MAX_CAPTURE_BYTES = 32 * 1024 * 1024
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
    delta = datetime.fromisoformat(match[1] + "+00:00") - FILETIME_EPOCH
    return (delta.days * 86400 + delta.seconds) * 10_000_000 + int((match[2] or "").ljust(7, "0"))


def format_filetime(ticks):
    seconds, fraction = divmod(ticks, 10_000_000)
    moment = FILETIME_EPOCH + timedelta(seconds=seconds)
    return f"{moment.isoformat(timespec='seconds')[:-6]}.{fraction:07d}Z"


def windows_style_variant_xml(record):
    # Limit the renderer override to the offline comparator. The original
    # reader output is captured separately and can be audited independently.
    def native_text(node):
        return format_filetime(node.unpack_qword(0))

    def boolean_text(node):
        return "true" if node.int32() != 0 else "false"

    def binary_text(node):
        return node.binary().hex().upper()

    def hex_text(node):
        return hex(int.from_bytes(node.hex(), "little"))

    with (
        patch.object(FiletimeTypeNode, "string", native_text),
        patch.object(BooleanTypeNode, "string", boolean_text),
        patch.object(BinaryTypeNode, "string", binary_text),
        patch.object(Hex32TypeNode, "string", hex_text),
        patch.object(Hex64TypeNode, "string", hex_text),
    ):
        return record.xml()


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


def decode_wstring_array(raw):
    if not raw:
        return ()
    text = raw.decode("utf-16-le")
    if not text.endswith("\0"):
        raise ValueError("Unterminated BinXML string array")
    return tuple(text[:-1].split("\0"))


def native_legacy_payload(record, payload):
    # Apply the semantic comparison only to the verified conditional
    # Data/Binary template and its native substitutions.
    if len(payload) != 1 or payload[0][:3] != (NS + "EventData", (), ""):
        return payload
    children = payload[0][3]
    if tuple(node[0] for node in children) != (NS + "Data", NS + "Binary"):
        return payload
    if any(node[1] or node[3] for node in children):
        return payload
    nested = [node.root() for node in record.root().substitutions()
              if isinstance(node, BXmlTypeNode)]
    if len(nested) != 1:
        return payload
    root = nested[0]
    template = root.template()
    if template.guid() != "ecd34601-0225-3e67-b639-d77b70281ce9":
        return payload
    elements = [node for node in template.children() if isinstance(node, OpenStartElementNode)]
    if len(elements) != 1 or elements[0].tag_name() != "EventData":
        return payload
    nodes = elements[0].children()
    if tuple(type(node) for node in nodes) != (
        CloseStartElementNode, OpenStartElementNode, OpenStartElementNode, CloseElementNode
    ):
        return payload
    for element, name, index in zip(nodes[1:3], ("Data", "Binary"), (0, 2), strict=True):
        tokens = element.children()
        if (element.tag_name() != name or tuple(type(token) for token in tokens) != (
            CloseStartElementNode, ConditionalSubstitutionNode, CloseElementNode
        ) or tokens[1].index() != index):
            return payload
    substitutions = root.substitutions()
    if len(substitutions) != 3:
        return payload
    array, size, binary = substitutions
    if (not isinstance(array, (WstringArrayTypeNode, NullTypeNode))
            or not isinstance(size, UnsignedDwordTypeNode)
            or not isinstance(binary, (BinaryTypeNode, NullTypeNode))):
        return payload
    values = decode_wstring_array(array.binary()) if isinstance(array, WstringArrayTypeNode) else ()
    result = [(NS + "Data", (), value, ()) for value in values]
    if isinstance(binary, BinaryTypeNode):
        result.append((NS + "Binary", (), binary.binary().hex().upper(), ()))
    return ((NS + "EventData", (), "", tuple(result)),)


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
    residuals = []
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
            binary_equivalent = binary_only_equivalent(left, right)
            payload["exact_bytes_equal_for_explicit_binary_fields"] += binary_equivalent
            if not binary_equivalent:
                kind = "text_only" if payload_view(left, text=False) == payload_view(right, text=False) else "structure_or_attributes"
                residuals.append({"record": python["record"], "event_id": python["event"], "kind": kind})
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
                unresolved_payload_records=sorted(residuals, key=lambda row: row["record"]),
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


def write_capture(directory, revision, outputs):
    if not re.fullmatch(r"[a-f0-9]{40}", revision or ""):
        raise ValueError("A full Git commit SHA is required for a capture")
    if any(len(content) > MAX_CAPTURE_BYTES for content in outputs.values()):
        raise ValueError("Reference capture exceeds the size limit")
    directory.mkdir(parents=True, exist_ok=False)
    for name, content in outputs.items():
        (directory / name).write_bytes(content)
    manifest = {"revision": revision, "fixture_sha256": FIXTURE_SHA256,
                "fixture_size": FIXTURE_SIZE,
                "files": {name: {"sha256": sha256(content).hexdigest(), "size": len(content)}
                          for name, content in sorted(outputs.items())}}
    (directory / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def main(path, capture_dir=None, revision=None, acceptance='legacy-typed'):
    if acceptance not in ('legacy-typed', 'native-rendered'):
        raise ValueError('Unknown acceptance mode')
    with path.open("rb") as fixture:
        source_bytes = fixture.read(FIXTURE_SIZE + 1)
    if len(source_bytes) != FIXTURE_SIZE or sha256(source_bytes).hexdigest() != FIXTURE_SHA256:
        raise ValueError("Public fixture digest or size mismatch")

    start = perf_counter()
    projected = []
    reference = []
    python_xml = []
    exact_reference = []
    semantic_reference = []
    exact_xml = []
    native_rendered_xml = []
    native_rendered_reference = []
    with TemporaryDirectory() as temp:
        retained = Path(temp) / "system.evtx"
        retained.write_bytes(source_bytes)
        with Evtx(str(retained)) as source:
            for record in source.records():
                xml = record.xml()
                row = event_row(ET.fromstring(xml))
                row["native_header_time"] = struct.unpack_from("<Q", source_bytes, record.offset() + 16)[0]
                reference.append(row)
                rendered = windows_style_variant_xml(record)
                exact_row = event_row(ET.fromstring(rendered))
                exact_row["native_header_time"] = row["native_header_time"]
                exact_reference.append(exact_row)
                native_payload = native_legacy_payload(record, exact_row["payload"])
                semantic_row = dict(exact_row, payload=native_payload)
                semantic_reference.append(semantic_row)
                native_rendered = render_verified_payload(rendered, exact_row["payload"], native_payload)
                native_row = event_row(ET.fromstring(native_rendered))
                native_row["native_header_time"] = row["native_header_time"]
                if native_row != semantic_row:
                    raise ValueError("Native XML round-trip differs from independently derived projection")
                native_rendered_reference.append(native_row)
                projected.append((record.record_num(), extract_projection(xml, set())["event_id"]))
                if capture_dir:
                    python_xml.append(b64encode(xml.encode("utf-8")))
                    exact_xml.append(b64encode(rendered.encode("utf-8")))
                    native_rendered_xml.append(b64encode(native_rendered.encode("utf-8")))
        python_both_renders_ms = round((perf_counter() - start) * 1000, 2)
        start = perf_counter()
        command = Path(__file__).with_name("windows_event_xml.ps1")
        output = subprocess.check_output(
            ["pwsh", "-NoProfile", "-NonInteractive", "-File", str(command), str(retained)],
            timeout=60,
        )
    windows_ms = round((perf_counter() - start) * 1000, 2)
    if len(output) > MAX_CAPTURE_BYTES:
        raise ValueError("Windows XML capture exceeds the size limit")
    independent = [event_row(ET.fromstring(b64decode(line, validate=True))) for line in output.splitlines()
                   if line.strip()]
    result = compare(independent, reference)
    exact_result = compare(independent, exact_reference)
    result["typed_variant_comparison"] = exact_result
    result["native_semantic_comparison"] = compare(independent, semantic_reference)
    result["native_rendered_comparison"] = compare(independent, native_rendered_reference)
    product_agrees = projected == [(r["record"], r["event"]) for r in reference]
    result.update(product_projection_agrees=product_agrees, python_both_renders_ms=python_both_renders_ms, windows_ms=windows_ms)
    # Retain the exact original gate as the default and disclose both results.
    legacy_passed = bool(product_agrees and exact_result["field_mismatches"] and not any(
        exact_result[field] for field in ("missing_from_windows", "missing_from_python",
                                    "duplicate_windows_records", "duplicate_python_records")
    ) and not any(exact_result["field_mismatches"].values()) and exact_result["max_timestamp_delta_100ns"] == 0)
    native_passed = native_reference_passes(result)
    result["acceptance"] = {"selected": acceptance, "legacy_typed_passed": legacy_passed,
                            "native_rendered_passed": native_passed}
    result_json = json.dumps(result, indent=2) + "\n"
    print(result_json, end="")
    if capture_dir:
        times = [{"record": row["record"], "filetime_100ns": row["native_header_time"],
                  "utc_exact": format_filetime(row["native_header_time"])} for row in reference]
        write_capture(capture_dir, revision, {
            "windows-xml.b64": output,
            "python-xml.b64": b"\n".join(python_xml) + b"\n",
            "python-typed-variant-xml.b64": b"\n".join(exact_xml) + b"\n",
            "python-native-rendered-xml.b64": b"\n".join(native_rendered_xml) + b"\n",
            "native-filetime.json": (json.dumps(times) + "\n").encode(),
            "comparison.json": result_json.encode(),
        })
    return 0 if (native_passed if acceptance == "native-rendered" else legacy_passed) else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path)
    parser.add_argument("--capture-dir", type=Path)
    parser.add_argument("--revision")
    parser.add_argument("--acceptance", choices=("legacy-typed", "native-rendered"), default="legacy-typed")
    options = parser.parse_args()
    if bool(options.capture_dir) != bool(options.revision):
        parser.error("--capture-dir and --revision must be supplied together")
    raise SystemExit(main(options.fixture.resolve(strict=True), options.capture_dir, options.revision, options.acceptance))
