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
