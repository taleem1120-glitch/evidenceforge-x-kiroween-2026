"""Local EVTX header acquisition. Payloads are never decoded or exported."""
import argparse
from datetime import timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import stat
import sys
from tempfile import TemporaryDirectory

from Evtx.Evtx import Evtx

MAX_BYTES = 32 * 1024 * 1024
MAX_RECORDS = 100_000
FILE_HEADER_SIZE = 4096
CHUNK_SIZE = 65536
CHUNK_HEADER_SIZE = 512


def inspect(path):
    # Hash and parse the same bounded private copy. The original is opened read-only.
    flags = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as original:
        info = os.fstat(original.fileno())
        if not stat.S_ISREG(info.st_mode) or not (FILE_HEADER_SIZE <= info.st_size <= MAX_BYTES):
            raise ValueError("Source must be a regular EVTX file between 4 KiB and 32 MiB")
        if (info.st_size - FILE_HEADER_SIZE) % CHUNK_SIZE:
            raise ValueError("Partial EVTX chunk")
        data = original.read(info.st_size + 1)
        final = os.fstat(original.fileno())
        if (len(data) != info.st_size
                or (info.st_mtime_ns, info.st_ctime_ns) != (final.st_mtime_ns, final.st_ctime_ns)):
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
                    timestamp = record.timestamp()
                    if timestamp.tzinfo is None:
                        timestamp = timestamp.replace(tzinfo=timezone.utc)
                    records.append({"record_number": number, "byte_offset": position,
                                    "timestamp_utc": timestamp.astimezone(timezone.utc).isoformat()})
                    position += length
                if position != offset + end:
                    raise ValueError("EVTX record sequence ended prematurely")
    return {"schema": "evidenceforge.evtx-headers.v1", "size_bytes": len(data),
            "sha256": sha256(data).hexdigest(), "file_dirty": dirty, "records": records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    args = parser.parse_args()
    try:
        report = inspect(args.input)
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
