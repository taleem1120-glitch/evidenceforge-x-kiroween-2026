import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { reviewCase } from "../web/engine.mjs";
import { ingestEvidence } from "../web/ingestion.mjs";

const epoch = Date.UTC(2026, 11, 11, 14);
const measures = [];
for (const events of [100, 1000, 5000]) {
  const records = Array.from({ length: events }, (_, i) => ({
    timestamp: new Date(epoch + i * 100).toISOString(),
    badge: `BADGE-${Math.floor(i / 2)}`, site: i % 2 ? "south" : "north"
  }));
  const input = [
    new File(["timestamp,badge,site\n" + records.filter((_, i) => i % 2 === 0)
      .map(r => `${r.timestamp},${r.badge},${r.site}`).join("\n")], "access.csv"),
    new File([records.filter((_, i) => i % 2 === 1).map(r => JSON.stringify(r)).join("\n")], "dispatch.jsonl")
  ];
  const samples = [];
  for (let iteration = 0; iteration < 6; iteration++) {
    const before = performance.now();
    const batch = await ingestEvidence(input, { actor: "Benchmark investigator" });
    const loaded = performance.now();
    const reviewed = reviewCase(batch.doc);
    const reviewedAt = performance.now();
    const exported = JSON.stringify({ ...reviewed, custody_events: batch.doc.custody_events,
      source_observations: batch.doc.events.map(({ id, observation, provenance }) =>
        ({ id, ...observation, ...provenance })) }, null, 2);
    const finished = performance.now();
    assert.equal(reviewed.correlations.length, events / 2);
    assert.ok(reviewed.correlations.every(match => match.delta_ms === 100));
    if (iteration) samples.push({ ingest: loaded - before, review: reviewedAt - loaded,
      export: finished - reviewedAt, export_bytes: Buffer.byteLength(exported) });
  }
  const median = key => +samples.map(s => s[key]).sort((a, b) => a - b)[2].toFixed(2);
  measures.push({ events, raw_bytes: input[0].size + input[1].size,
    median_ingest_ms: median("ingest"), median_review_ms: median("review"),
    median_export_ms: median("export"), export_bytes: median("export_bytes"),
    process_peak_rss_kib: process.resourceUsage().maxRSS,
    exact_expected_deltas: events / 2 });
}
console.log(JSON.stringify({ node: process.version, repetitions: 5, measures }, null, 2));
