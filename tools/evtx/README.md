# Offline native EVTX header extraction

Use a local environment containing the versions in requirements.txt. Run `python tools/evtx/inspect_headers.py FILE.evtx` to write a JSON report with the original SHA-256, byte size, dirty flag, record numbers, source offsets and normalized UTC timestamps. The helper reads original bytes once and inspects a private temporary copy. It checks the size, signature, file and chunk checksums, and record boundaries. It never parses or exports the XML event payload. It uses the chunks enumerated by the parser, with no deleted-record carving or recovery claim. A dirty flag warrants review of completeness. Run in an isolated local environment and apply an external time limit for untrusted files. The helper does not import these reports into the browser or store the originals.

The pinned parser is python-evtx 0.8.1 (Apache-2.0). Its pinned hexdump dependency declares Public Domain. The optional Python tool is separate from the existing browser and Node tests.

## Reproduction

Download the upstream public system.evtx test fixture from the exact commit below and save it locally. The upstream fixture provenance file identifies the Plaso project as its source. The fixture is not redistributed here. Run:

```sh
python tools/evtx/test_public_fixture.py system.evtx
```

The validated fixture SHA-256 is `ccb83cfefc9038017224cd97b800b66e248fe14529649ddf47907e5a2021449e`. The tool reported 1,601 record headers from 1,118,208 bytes. These checks establish bounded extraction behavior for that fixture and rejection of four derived corrupt inputs. No field accuracy claim follows from the sample.

[Fixture at pinned revision](https://github.com/williballenthin/python-evtx/blob/27b747aa298e78edfa94f16bfa3045b371242cc6/tests/data/system.evtx) · [Upstream fixture provenance](https://github.com/williballenthin/python-evtx/blob/27b747aa298e78edfa94f16bfa3045b371242cc6/tests/data/readme.md)
