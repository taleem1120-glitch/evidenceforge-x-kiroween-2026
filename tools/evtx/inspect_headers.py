"""Local EVTX acquisition with explicit, bounded structured payload selection."""
import argparse
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import os
import re
from pathlib import Path
import stat
import struct
import sys
from tempfile import TemporaryDirectory
from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException

MAX_BYTES = 32 * 1024 * 1024
MAX_RECORDS = 100_000
FILE_HEADER_SIZE = 4096
CHUNK_SIZE = 65536
CHUNK_HEADER_SIZE = 512
MAX_XML_CHARS = 262_144
MAX_TOTAL_XML_CHARS = 32 * 1024 * 1024
FIELD_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_.-]{0,63}\Z")
NAMESPACE = "{http://schemas.microsoft.com/win/2004/08/events/event}"


def extract_projection(xml, selected_fields):
    if len(xml) > MAX_XML_CHARS:
        raise ValueError("Unsafe or oversized EVTX event XML")
    try:
        root = ElementTree.fromstring(xml, forbid_dtd=True, forbid_entities=True, forbid_external=True)
    except (ElementTree.ParseError, DefusedXmlException) as error:
        raise ValueError("Invalid EVTX event XML") from error
    if root.tag != NAMESPACE + "Event":
        raise ValueError("Unexpected EVTX event namespace")
    system = root.find(NAMESPACE + "System")
    identifier = system.find(NAMESPACE + "EventID") if system is not None else None
    if (identifier is None or not identifier.text
            or not re.fullmatch(r"[0-9]{1,5}", identifier.text.strip())
            or int(identifier.text) > 65535):
        raise ValueError("Invalid EVTX event identifier")
    projection = {"event_id": int(identifier.text)}
    event_data = root.find(NAMESPACE + "EventData")
    fields = {}
    if event_data is not None:
        for field in event_data.findall(NAMESPACE + "Data"):
            name = field.get("Name")
            if name not in selected_fields:
                continue
            if name in fields or len(field) or not re.fullmatch(r"-?[0-9]{1,16}", field.text or ""):
                raise ValueError("Requested EVTX value is duplicate or not a bounded integer")
            fields[name] = int(field.text)
    if selected_fields:
        projection["numeric_event_data"] = fields
    return projection


def inspect(path, *, include_event_id=False, numeric_fields=()):
    try:
        from Evtx.Evtx import Evtx
    except ImportError as error:
        raise ValueError("Install the pinned dependencies in tools/evtx/requirements.txt") from error
    selected_fields = set(numeric_fields)
    if (len(numeric_fields) > 16 or len(numeric_fields) != len(selected_fields)
            or not all(FIELD_NAME.fullmatch(name) for name in selected_fields)):
        raise ValueError("Select up to 16 distinct named numeric fields")
    include_payload = include_event_id or bool(selected_fields)
    remaining_xml = MAX_TOTAL_XML_CHARS
    # Hash and parse the same bounded private copy. The original is opened read-only.
    path = Path(path)
    def identity(info):
        return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns

    before = path.lstat()
    if not stat.S_ISREG(before.st_mode):
        raise ValueError("Source must be a regular EVTX file without following symlinks")
    flags = (os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
             | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0))
    with os.fdopen(os.open(path, flags), "rb") as original:
        info = os.fstat(original.fileno())
        if not stat.S_ISREG(info.st_mode) or not (FILE_HEADER_SIZE <= info.st_size <= MAX_BYTES):
            raise ValueError("Source must be a regular EVTX file between 4 KiB and 32 MiB")
        if identity(before) != identity(info):
            raise ValueError("Source changed before reading")
        if (info.st_size - FILE_HEADER_SIZE) % CHUNK_SIZE:
            raise ValueError("Partial EVTX chunk")
        data = original.read(info.st_size + 1)
        final = os.fstat(original.fileno())
        if (len(data) != info.st_size or identity(info) != identity(final)
                or identity(info) != identity(path.lstat())):
            raise ValueError("Source changed while reading")
    if not data.startswith(b"ElfFile\0"):
        raise ValueError("Invalid EVTX file signature")

    records = []
    record_numbers = set()
    with TemporaryDirectory(prefix="efx-evtx-") as directory:
        snapshot = Path(directory) / "snapshot.evtx"
        snapshot.write_bytes(data)
        with Evtx(str(snapshot)) as parser:
            header = parser.get_file_header()
            if not header.verify():
                raise ValueError("Invalid EVTX header")
            dirty = header.is_dirty()
            for chunk in parser.chunks():
                offset = chunk.offset()
                end = chunk.next_record_offset()
                if (offset < FILE_HEADER_SIZE or offset + CHUNK_SIZE > len(data)
                        or not CHUNK_HEADER_SIZE <= end <= CHUNK_SIZE or not chunk.verify()):
                    raise ValueError("Invalid EVTX chunk boundaries or checksum")
                position = offset + CHUNK_HEADER_SIZE
                for record in chunk.records():
                    length = record.length()
                    if (record.offset() != position or record.magic() != 0x2A2A or length < 28
                            or position + length > offset + end or not record.verify()):
                        raise ValueError("Invalid EVTX record boundaries")
                    if len(records) >= MAX_RECORDS:
                        raise ValueError("EVTX exceeds record limit")
                    number = record.record_num()
                    if number in record_numbers:
                        raise ValueError("Duplicate EVTX record number")
                    record_numbers.add(number)
                    ticks = struct.unpack_from("<Q", data, position + 16)[0]
                    try:
                        timestamp = datetime(1601, 1, 1, tzinfo=timezone.utc) + timedelta(
                            microseconds=ticks // 10
                        )
                    except OverflowError as error:
                        raise ValueError("EVTX timestamp is outside the supported range") from error
                    item = {"record_number": number, "byte_offset": position,
                            "timestamp_utc": timestamp.isoformat()}
                    if include_payload:
                        xml = record.xml()
                        remaining_xml -= len(xml)
                        if remaining_xml < 0:
                            raise ValueError("EVTX aggregate event XML budget exceeded")
                        item.update(extract_projection(xml, selected_fields))
                    records.append(item)
                    position += length
                if position != offset + end:
                    raise ValueError("EVTX record sequence ended prematurely")
    schema = "evidenceforge.evtx-event-projection.v1" if include_payload else "evidenceforge.evtx-headers.v1"
    return {"schema": schema, "size_bytes": len(data),
            "sha256": sha256(data).hexdigest(), "file_dirty": dirty, "records": records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--event-id", action="store_true", help="Decode event XML and include system event identifiers")
    parser.add_argument("--numeric-field", action="append", default=[], metavar="NAME",
                        help="Opt in to a named integer EventData field from authorized evidence")
    args = parser.parse_args()
    try:
        report = inspect(args.input, include_event_id=args.event_id, numeric_fields=args.numeric_field)
    except (OSError, ValueError, OverflowError) as error:
        print(f"EVTX rejected: {error}", file=sys.stderr)
        return 1
    except Exception as error:
        print(f"EVTX parser rejected the input ({type(error).__name__})", file=sys.stderr)
        return 1
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
