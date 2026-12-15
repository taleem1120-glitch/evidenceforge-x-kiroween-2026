# Offline native EVTX header extraction

Use a local environment containing the versions in requirements.txt. Run `python tools/evtx/inspect_headers.py FILE.evtx` to write a JSON report with the original SHA-256, byte size, dirty flag, record numbers, source offsets and normalized UTC timestamps. The helper reads original bytes once and inspects a private temporary copy. It checks the size, signature, file and chunk checksums, and record boundaries. Default mode keeps the existing header-only output. With `--event-id`, the tool decodes event XML and exports the numeric System EventID alongside each source offset. Repeat `--numeric-field NAME` to opt into specific integer EventData fields from authorized evidence. Missing selected fields are represented by their absence. Duplicate, nested or nonnumeric selected fields reject the file. Free text, computer names and arbitrary XML are excluded from export. Selection does not itself determine whether a numeric field is sensitive. Only request fields approved for the case. It uses the chunks enumerated by the parser, with no deleted-record carving or recovery claim. A dirty flag warrants review of completeness. Run in an isolated local environment and apply an external time limit for untrusted files. The helper does not import these reports into the browser or store the originals.

The pinned parser is python-evtx 0.8.1 (Apache-2.0). Its pinned hexdump dependency declares Public Domain. The optional Python tool is separate from the existing browser and Node tests.

## Reproduction

Download the upstream public system.evtx test fixture from the exact commit below and save it locally. The upstream fixture provenance file identifies the Plaso project as its source. The fixture is not redistributed here. Run:

```sh
python tools/evtx/test_public_fixture.py system.evtx
```

The validated fixture SHA-256 is `ccb83cfefc9038017224cd97b800b66e248fe14529649ddf47907e5a2021449e`. The tool reported 1,601 record headers from 1,118,208 bytes. These checks establish bounded extraction behavior for that fixture and rejection of four derived corrupt inputs. No field accuracy claim follows from the sample.

[Fixture at pinned revision](https://github.com/williballenthin/python-evtx/blob/27b747aa298e78edfa94f16bfa3045b371242cc6/tests/data/system.evtx) · [Upstream fixture provenance](https://github.com/williballenthin/python-evtx/blob/27b747aa298e78edfa94f16bfa3045b371242cc6/tests/data/readme.md)

The event-ID projection returned 1,601 identifiers with 41 distinct event IDs on the pinned public fixture. The numeric EventData projection was checked using synthetic XML. Run `python3 -m unittest discover -s tools/evtx -p test_projection.py` for that contract.

## Review beside the original in the browser

Generate an event projection with `python tools/evtx/inspect_headers.py SYSTEM.evtx --event-id > projection.json`. In the local EvidenceForge viewer, open **Review an EVTX projection**, select the original and the JSON and match them before loading the timeline. The viewer computes SHA-256 from the selected original, checks the projection shape and preserves record offsets and source timestamp precision in the review export. The browser does not reparse native EVTX or authenticate extracted fields. Treat the projection as an externally derived document and reproduce it with the offline extractor when independent validation is needed.

The browser limit is 5,000 projected records, 32 MiB for the original and 4 MiB for projection JSON. The browser uses millisecond display resolution and retains the supplied source timestamp in provenance. Encrypted EVTX archives can retain an original up to 32 MiB and projection JSON up to 4 MiB. Larger EVTX archives use the EFX-ARCHIVE-2 format and require the updated viewer for recovery. The legacy archive format and its existing limit remain supported. Recovery reruns the original hash and native record checks before displaying the timeline. Export review findings separately.

The browser also validates each projected record number and offset against the native EVTX record header and size trailer. The record must end within the chunk's used area, as declared by its native free-space offset. The projection can still omit events or report incorrect decoded timestamps, event IDs or payload values. Re-run the offline extractor independently to validate those fields.

Timeline display now uses the native record FILETIME at millisecond resolution. A difference greater than one millisecond between the supplied projection time and the native header rejects the import. The one-millisecond margin accounts for rounding by the offline Python extractor. The external timestamp is preserved for review.

## Windows reference capture

The Windows workflow accepts the pinned public fixture only. It retains the raw XML from both readers as Base64 lines, exact native FILETIME values and UTC representations with seven fractional digits, and the comparison report. The artifact manifest records the Git commit, fixture SHA-256 and byte size, and the SHA-256 and size of each artifact. The artifact is retained when the strict comparison fails so unresolved records can be examined without rerunning the reader.

Textual differences continue to fail the strict comparison. The diagnostic report separately groups proven byte-equivalent Binary encodings and identifies unresolved records by event and record number. Native FILETIME values remain integers; the formatted UTC view is derived without float conversion or rounding.

The comparator preserves the upstream XML and emits a second Python XML
capture using the original unsigned FILETIME ticks for every typed FILETIME
in BinXML. The strict gate uses this corrected rendering, requires zero
timestamp delta (100 ns resolution) and still rejects all payload mismatches.
The untouched upstream comparison and byte-equivalence diagnostics remain
available in the report.

The second rendering now also formats native Boolean, Binary, Hex32 and Hex64
substitutions in the spelling observed in Windows on the pinned public fixture.
Plain string values are retained, including text that could look like a Boolean
or Base64. The strict check still treats structural differences as failures.
Inspect the untouched upstream XML separately from `typed_variant_comparison`.

`native_semantic_comparison` independently checks the legacy EventData
template's conditional Data and Binary substitutions. It decodes native
UTF-16LE string arrays in order, retaining empty members, and omits only
typed nulls in the verified conditional slots. The captured Python XML
and the strict typed comparison remain unchanged. On the pinned fixture,
the strict check still reports 58 structural differences, while the
semantic comparison resolves them against the saved Windows reference.
The result is limited to this template and fixture.
