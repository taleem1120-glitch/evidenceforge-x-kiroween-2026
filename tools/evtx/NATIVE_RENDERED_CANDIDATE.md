# Native legacy XML candidate — 2026-12-15

Baseline: 58236a3f2f0767c59b8278597a81e4e3ddcdecb1. Windows Actions run 49465050773 (job 152271316839).
Verified historical log: 1601 records in each reader; zero missing or duplicate
records; zero event and provider mismatches. Original decoder maximum time delta
26 ticks (2.6 microseconds), 405 timestamp mismatches under its >1 microsecond
threshold and 1403 payload mismatches. Typed rendering gives zero timestamp
delta, 58 payload mismatches. Native semantic projection gives zero differences
in the compared fields on this fixture.

This isolated candidate renders the already verified native Data/Binary template
projection as XML, reparses it, checks exact round-trip agreement, and compares
that result against Windows. Captures the new rendering separately and retains
the untouched and typed renderer captures. No blanket attribute removal, string
normalization or comparison threshold change. The existing strict return code
is intentionally unchanged until the new renderer is verified on Windows.
This is a candidate for resolving the representation discrepancy, not a
validated production decoder or a claim of complete XML equivalence.

Seven standalone tests passed locally under Python using synthetic XML.
The integrated comparator and Windows public fixture have not been run in this
environment. Reproduce standalone: python -m unittest discover -s tools/evtx
-p test_native_legacy_xml.py -v (single line). Run existing Windows reference
workflow against a reviewed candidate, with no charges and no changes to the
contest or production branches. Review native_rendered_comparison and archived
raw bytes; promote only after separate strict acceptance.
