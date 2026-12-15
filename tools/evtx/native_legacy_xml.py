"""Render an already verified native legacy EventData projection, offline only."""
from xml.etree import ElementTree as ET

NS = "{http://schemas.microsoft.com/win/2004/08/events/event}"


def render_verified_payload(xml, before, after):
    """Replace only the proven Data/Binary template; retain original on no change."""
    if before == after:
        return xml
    event = ET.fromstring(xml)
    targets = event.findall(NS + "EventData")
    if event.tag != NS + "Event" or len(targets) != 1 or event.find(NS + "UserData") is not None:
        raise ValueError("Unexpected legacy event structure")
    target = targets[0]
    if (target.attrib or (target.text or "").strip() or (target.tail or "").strip()
            or tuple(child.tag for child in target) != (NS + "Data", NS + "Binary")
            or any(child.attrib or len(child) or (child.tail or "").strip() for child in target)):
        raise ValueError("Unexpected legacy template structure")
    original = ((NS + "EventData", (), "", tuple(
        (child.tag, (), child.text or "", ()) for child in target)),)
    if before != original or len(after) != 1 or after[0][:3] != (NS + "EventData", (), ""):
        raise ValueError("Legacy projection mismatch")
    binary_seen = False
    for tag, attrs, value, children in after[0][3]:
        if attrs or children or not isinstance(value, str) or binary_seen:
            raise ValueError("Unexpected native payload node")
        if tag == NS + "Binary":
            binary_seen = True
        elif tag != NS + "Data":
            raise ValueError("Unexpected native payload tag")
    for child in list(target):
        target.remove(child)
    for tag, _, value, _ in after[0][3]:
        ET.SubElement(target, tag).text = value
    # XML parsers normalize literal CR and CRLF in text. A character
    # reference retains the original native UTF-16 string on reparse.
    rendered = ET.tostring(event, encoding="unicode").replace("\r", "&#13;")
    reparsed = ET.fromstring(rendered)  # Reject invalid XML characters.
    actual = tuple((child.tag, (), child.text or "", ())
                   for child in reparsed.find(NS + "EventData"))
    if actual != after[0][3]:
        raise ValueError("Native payload changed during XML round-trip")
    return rendered
