import unittest
from itertools import product
from xml.etree import ElementTree as ET
from native_legacy_xml import NS, render_verified_payload

XML = '<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event"><System><EventID>6013</EventID></System><EventData><Data>old</Data><Binary>00</Binary></EventData></Event>'


def payload(*nodes):
    return ((NS + "EventData", (), "", tuple((NS + tag, (), text, ()) for tag, text in nodes)),)


BEFORE = payload(("Data", "old"), ("Binary", "00"))


class NativeLegacyXmlTests(unittest.TestCase):
    def test_no_change_preserves_original(self):
        self.assertEqual(render_verified_payload(XML, BEFORE, BEFORE), XML)

    def test_native_members_and_escaping(self):
        after = payload(("Data", "a<&"), ("Data", ""), ("Data", "日本😀"), ("Binary", "00FF"))
        root = ET.fromstring(render_verified_payload(XML, BEFORE, after))
        self.assertEqual(root.findtext(NS + "System/" + NS + "EventID"), "6013")
        self.assertEqual([(x.tag, x.text or "") for x in root.find(NS + "EventData")],
                         [(NS + "Data", "a<&"), (NS + "Data", ""), (NS + "Data", "日本😀"), (NS + "Binary", "00FF")])

    def test_native_nulls_are_omitted(self):
        root = ET.fromstring(render_verified_payload(XML, BEFORE, payload()))
        self.assertEqual(len(root.find(NS + "EventData")), 0)

    def test_reject_unverified_structure(self):
        after = payload(("Data", "new"))
        for xml in (XML.replace('<Data>', '<Data Name="x">'), XML.replace('</Data>', '</Data>tail'), XML.replace('</Event>', '<UserData/></Event>')):
            with self.assertRaises(ValueError):
                render_verified_payload(xml, BEFORE, after)

    def test_reject_projection_mismatch(self):
        with self.assertRaises(ValueError):
            render_verified_payload(XML, payload(("Data", "wrong")), payload())

    def test_reject_invalid_nodes(self):
        for after in (payload(("Binary", "00"), ("Data", "x")), payload(("Other", "x"))):
            with self.assertRaises(ValueError):
                render_verified_payload(XML, BEFORE, after)

    def test_preserve_carriage_returns_and_mixed_whitespace(self):
        value = "first\rsecond\r\nthird\n\tlast"
        root = ET.fromstring(render_verified_payload(XML, BEFORE, payload(("Data", value))))
        self.assertEqual(root.find(NS + "EventData")[0].text, value)

    def test_exhaustive_short_native_text_round_trips(self):
        alphabet = ("\r", "\n", "\t", " ", "<", "&", "ع", "😀")
        for chars in product(alphabet, repeat=3):
            value = "".join(chars)
            with self.subTest(value=value):
                root = ET.fromstring(render_verified_payload(XML, BEFORE, payload(("Data", value))))
                self.assertEqual(root.find(NS + "EventData")[0].text, value)

    def test_reject_invalid_xml_character(self):
        with self.assertRaises(ET.ParseError):
            render_verified_payload(XML, BEFORE, payload(("Data", "bad\x00")))


if __name__ == '__main__':
    unittest.main()
