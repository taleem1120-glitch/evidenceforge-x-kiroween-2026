import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from inspect_headers import extract_projection, inspect

HEAD = '<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event">'
SYSTEM = "<System><EventID>42</EventID><Computer>private-host</Computer></System>"


class ProjectionTests(unittest.TestCase):
    def test_source_path_must_still_identify_the_read_file(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / "system.evtx"
            replacement = Path(directory) / "replacement.evtx"
            source.write_bytes(b"\0" * 4096)
            replacement.write_bytes(b"\0" * 4096)
            with patch.object(Path, "lstat", side_effect=[source.lstat(), replacement.lstat()]):
                with self.assertRaisesRegex(ValueError, "Source changed while reading"):
                    inspect(source)

    def test_exports_only_explicit_numeric_fields(self):
        xml = HEAD + SYSTEM + ('<EventData><Data Name="Count">15</Data>'
                              '<Data Name="User">private-name</Data></EventData></Event>')
        self.assertEqual(extract_projection(xml, {"Count"}),
                         {"event_id": 42, "numeric_event_data": {"Count": 15}})
        self.assertEqual(extract_projection(xml, set()), {"event_id": 42})

    def test_rejects_xml_declarations_for_entities_and_malformed_xml(self):
        for xml in ('<!DOCTYPE Event [<!ENTITY name "sample">]>' + HEAD + SYSTEM + "</Event>",
                    HEAD + SYSTEM, HEAD + " " * 262_145 + "</Event>"):
            with self.assertRaises(ValueError):
                extract_projection(xml, set())

    def test_rejects_duplicate_non_numeric_and_nested_selected_values(self):
        for body in ('<Data Name="Count">1</Data><Data Name="Count">2</Data>',
                     '<Data Name="Count">some text</Data>',
                     '<Data Name="Count"><Other/>12</Data>'):
            with self.assertRaisesRegex(ValueError, "duplicate or not"):
                extract_projection(HEAD + SYSTEM + f"<EventData>{body}</EventData></Event>", {"Count"})
