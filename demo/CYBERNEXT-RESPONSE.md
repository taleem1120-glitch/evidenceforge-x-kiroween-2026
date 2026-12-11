# CyberNext feedback response | CN-WCEVXAUS

EvidenceForge X now demonstrates a focused warehouse access investigation. Two separately documented source records are linked to an investigator-prepared case. The display lets the investigator trace a location discrepancy back to timestamps, source evidence and provenance roots.

| Judge feedback | Acceptance evidence |
| --- | --- |
| Show evidence unification | The normalized case references a badge-controller CSV and dispatcher JSONL. Both original byte streams matched their declared SHA-256 and both rejected changed bytes in the automated test. The workflow currently requires a prepared case JSON with normalized observations. |
| Demonstrate added value in timeline and correlation | On this fixture the parent commit listed the .001-second event before the whole-second event and surfaced zero inferred leads. The candidate orders the four events correctly and surfaces one review lead from two roots, 19,999 ms apart, even with zero declared links. A derivative cannot corroborate its own root. |
| Explain findings and preserve traceability | The relationship view and JSON review carry the two event IDs, evidence IDs, roots, site IDs and elapsed milliseconds. The custody test reports the missing history for DISPATCH. |

The fixed 60-second window and exact identifier comparison are review rules for this demonstration. Clock error, site mapping errors and shared upstream sources can produce misleading associations. No independent or field validation, competitor benchmark or population-level accuracy measurement was performed. CSV and JSONL originals are checked as bytes. Automated format ingestion and signed custody remain open.

## Reproduce and record

1. Run `node --test --test-isolation=none tests/*.test.mjs` from the repository root. The development candidate passed 17 tests locally.
2. Serve the repository on localhost with `python3 -m http.server 8080` and open `/web/`. Load `demo/loading-dock.json` through the case file control. Capture the timeline once the four events appear.
3. Open **Relationships** and capture the Gate A versus Gate B finding. Trace the reported observation IDs and confirm the analyst excerpt descends from ACCESS.
4. In **Verify file hash**, select ACCESS and verify `demo/badge-controller.csv`. Select DISPATCH and verify `demo/dispatch-journal.jsonl`. Demonstrate rejection using a local copy with one added newline.
5. Open **Report**, export the review JSON and retain the exported finding with the recording.

English narration: “Investigators can receive access logs and dispatch records with inconsistent site claims. EvidenceForge X puts their observations on one UTC timeline, traces copies to their sources and flags the same badge at different gates 19.999 seconds apart. We can inspect the records behind the lead and verify each original against its SHA-256. The investigator still checks the clocks and site mappings before drawing a conclusion.”

Arabic captions: «قد يتلقى المحقق سجلات دخول وتوزيع تتعارض فيها المواقع. يرتّب EvidenceForge X الأحداث بتوقيت UTC، ويربط المقتطف بأصله، ويبرز رصد البطاقة نفسها عند بوابتين بفاصل 19.999 ثانية. يمكن تتبع السجلات والتحقق من بصمة كل أصل. يراجع المحقق الساعات وربط المواقع قبل الاستنتاج.»

## Reproducible comparison

Run `node demo/benchmark.mjs`. Eight synthetic scenarios cover the inclusive 60-second boundary, near-boundary exclusion, simultaneous observations, same-site agreement, distinct entities, derivative evidence and mixed provenance. Expected labels encode the stated review rule. The new rule reported 3/3 positive leads and 0/5 false flags. The declared-link-only baseline yielded 0/3 positive leads and 0/5 false flags because the test inputs had no predeclared links. This comparison isolates the added inference capability. It does not measure real-world accuracy or investigator time saved. The same command reports median engine latency for nine runs at 5,000 events after one warm-up, excluding file I/O and rendering.

## Competitive context

| Tool | Documented focus | EvidenceForge comparison |
| --- | --- | --- |
| [Timesketch](https://timesketch.org/) | Collaborative forensic timeline analysis | EvidenceForge demonstrates a browser-local, single-case workflow with explicit roots on each correlation lead. Collaboration and like-for-like import or scale benchmarks remain untested. |
| [Autopsy](https://www.sleuthkit.org/autopsy/) | Digital forensics platform for acquisition-derived source examination and ingest modules | EvidenceForge is a review layer for prepared observations and original byte checks. Automated acquisition and native intake breadth remain gaps. |

The tool descriptions are based on public product documentation. Competitor precision, recall and latency were not measured.

## Original-file investigation

In the browser, enter a synthetic actor label and select `badge-controller.csv` and `dispatch-journal.jsonl` together in **Import badge and site records from original files**. The application reads original UTF-8 bytes, hashes them before parsing, and normalizes timestamp, badge and site fields. JSON arrays and JSON-lines logs use the same field contract. The original files produce three events and one Gate A/Gate B lead at 20.000 seconds. The older prepared case contains an extra analyst excerpt, which accounts for its 19.999-second result.

Open **Evidence** to download the original bytes, **Verify file hash** to compare against the displayed source digest, and **Report** to export the JSON. The export includes original filenames, format, size, SHA-256, numbered observations, as-recorded timestamps and operator-attributed import events. The browser flow was exercised in Chromium and the downloaded CSV was byte-for-byte identical. An altered copy was rejected by hash verification.

Limitations: source originals stay in memory until a new review or page reload. The operator label is self-reported. There is no signed custody, authenticated collector or source clock correction. Import hashes establish identity of imported bytes. Authenticity requires a trusted prior digest or other independent provenance. EVTX and generic unstructured logs are outside the supported contract.

## Scale and audit reproduction

Use `node --test tests/*.test.mjs`, `node demo/benchmark.mjs` and `node demo/ingestion-benchmark.mjs` with Node 24. The second benchmark measures parsing and hashing, engine review, and JSON encoding at 100, 1,000 and 5,000 events. It reports peak RSS for the full Node process and checks every expected time delta. Browser rendering and real investigator performance are outside those timings. The generated records exercise known rule behavior; they do not provide independent population estimates. Direct Timesketch/Autopsy performance tests and appropriate independently labeled public evidence remain open.

## Timestamped text and clock methods

UTF-8 text logs accept a strict explicit-zone timestamp followed by a printable message. The original bytes, line number and timestamp are retained. The report labels these events `timestamp_only`. Messages join the timeline without contributing entity or site associations. Files with malformed lines, duplicate messages at the same normalized instant, or mixed JSON and plain-text grammars fail as a batch. JSON-lines `.log` still works.

The independent `web/clock-reconciliation.mjs` module estimates linear drift between two externally matched reference anchors. It preserves source timestamps, interpolates a correction and propagates stated anchor error bounds. It rejects extrapolation. The window check can return uncertain when an error bound crosses the threshold. The browser review does not automatically apply this calibration. Calibration quality, nonlinear drift and reference provenance need independent confirmation.

The ingestion tests and the three clock tests run through the existing commercial-branch workflow. Native EVTX, authenticated custody and persistent encrypted evidence storage were not exercised by this candidate.

## Clock approval and encrypted original-file recovery

For a case or original-file import, copy the evidence identifiers from Evidence. Open Clock calibration and provide a JSON array of objects with `evidence_id` and `anchors`. Each pair contains `source_time`, `reference_time` and `uncertainty_ms` for independently matched reference observations. Review those inputs, approve the checkbox and apply. The timeline shows recorded UTC and estimated UTC with bounds for calibrated events. The export retains both values and the supplied anchors. An uncertain time-window match is presented for follow-up and excluded from the correlation leads. Restore recorded times to remove the overlay. The approval is a local interaction and does not authenticate an operator.

After importing originals, use Encrypted evidence archive to download an AES-256-GCM envelope with PBKDF2-SHA-256 (600,000 iterations), a random salt and a random nonce. Reopen the application, enter the passphrase, and select the archive. Recovery authenticates the complete envelope and recalculates each original SHA-256. Save and store the passphrase separately. The envelope carries the original bytes and import metadata. Export review output separately. There is no managed key escrow, role-based access or signature. Anyone with the file and passphrase can recover it. A strong passphrase matters because a copied archive permits offline guessing.

Institutional evaluation should distinguish portable encrypted recovery from a managed evidence repository, and explicit clock approval from authenticated custody. Require independent parser review and real, independently labeled clocks before relying on the new features in a field investigation.

## Independently verifiable custody prototype

The offline Node module `custody/signed-ledger.mjs` signs case-scoped custody records with Ed25519. The signing key fingerprint resolves to an operator and permitted actions in a separately provisioned role registry. Records bind the case, operator, evidence digest, action, timestamp, ordinal, and preceding signed record. The verifier requires a separately retained case/count/head checkpoint to detect truncation, including a valid older prefix.

Run `node custody/verify-ledger.mjs LEDGER TRUST_REGISTRY CHECKPOINT` on a separate machine with Node 24. Obtain the registry and checkpoint through a trusted channel independent of the ledger supplier. Check original evidence hashes separately. The synthetic qualification used a collector and examiner with distinct ephemeral keys. Tests reject record edits, substituted signatures, unauthorized roles and keys, cross-case registration, reordering, replay and truncation.

This prototype verifies possession of a provisioned key and allowed actions. Organizational enrollment, key rotation and revocation, authenticated browser sessions, role enforcement for evidence storage, trusted timestamps, and durable independent publication of checkpoints remain open. It does not sign the browser’s self-reported import entries automatically. Do not treat the registry supplied by an untrusted ledger holder as a trust root.
