"""Verify byte integrity of the generated public-fixture capture, not authenticity."""
import argparse
import hashlib
import json
from pathlib import Path
import re

FIXTURE_SHA256 = "ccb83cfefc9038017224cd97b800b66e248fe14529649ddf47907e5a2021449e"
FIXTURE_SIZE = 1118208
MAX_BYTES = 32 * 1024 * 1024
FILES = frozenset({"windows-xml.b64", "python-xml.b64", "python-typed-variant-xml.b64",
                   "python-native-rendered-xml.b64", "native-filetime.json", "comparison.json"})


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate manifest key")
        result[key] = value
    return result


def read_bounded(path, limit):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected regular capture file: {path.name}")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"Capture size limit exceeded: {path.name}")
    return data


def verify_capture(directory, revision):
    """Check the manifest and all six files in a trusted, completed run directory."""
    directory = Path(directory)
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("Expected capture directory")
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Expected full revision SHA")
    if {p.name for p in directory.iterdir()} != FILES | {"manifest.json"}:
        raise ValueError("Unexpected capture file set")
    manifest = json.loads(read_bounded(directory / "manifest.json", 65536), object_pairs_hook=unique_fields)
    if not isinstance(manifest, dict) or manifest.get("revision") != revision or manifest.get("fixture_sha256") != FIXTURE_SHA256 or manifest.get("fixture_size") != FIXTURE_SIZE:
        raise ValueError("Capture revision or public fixture identity mismatch")
    entries = manifest.get("files")
    if not isinstance(entries, dict) or set(entries) != FILES:
        raise ValueError("Unexpected manifest file set")
    total = 0
    for name in sorted(FILES):
        entry = entries[name]
        if not isinstance(entry, dict) or type(entry.get("size")) is not int or not 0 <= entry["size"] <= MAX_BYTES:
            raise ValueError(f"Invalid declared size: {name}")
        data = read_bounded(directory / name, entry["size"])
        if len(data) != entry["size"] or hashlib.sha256(data).hexdigest() != entry.get("sha256"):
            raise ValueError(f"Capture integrity mismatch: {name}")
        total += len(data)
    return {"verified_files": len(FILES), "verified_bytes": total, "manifest": manifest}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    print(json.dumps(verify_capture(args.directory, args.revision), indent=2))
