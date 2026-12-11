import test from "node:test";
import assert from "node:assert/strict";
import { classifyTimeWindow, reconcileTimestamp } from "../web/clock-reconciliation.mjs";

const anchors = [
  { source_time: "2026-12-11T14:00:01Z", reference_time: "2026-12-11T14:00:00Z", uncertainty_ms: 10 },
  { source_time: "2026-12-11T14:01:03Z", reference_time: "2026-12-11T14:01:00Z", uncertainty_ms: 30 }
];

test("estimates offset and drift while preserving the original timestamp", () => {
  const output = reconcileTimestamp("2026-12-11T17:00:32+03:00", [...anchors].reverse());
  assert.equal(output.estimated_timestamp_utc, "2026-12-11T14:00:30.000Z");
  assert.equal(output.timestamp_as_recorded, "2026-12-11T17:00:32+03:00");
  assert.equal(output.correction_ms, -2000);
  assert.equal(output.uncertainty_ms, 21);
  assert.equal(Math.round(output.estimated_drift_ppm), 33333);
});

test("refuses extrapolation, invalid uncertainty and reversed reference clocks", () => {
  assert.throws(() => reconcileTimestamp("2026-12-11T14:00:00Z", anchors), /outside/);
  assert.throws(() => reconcileTimestamp(anchors[0].source_time,
    [{ ...anchors[0], uncertainty_ms: -1 }, anchors[1]]), /nonnegative/);
  assert.throws(() => reconcileTimestamp(anchors[0].source_time,
    [{ ...anchors[0], reference_time: anchors[1].reference_time }, anchors[1]]), /progress/);
});

test("classifies a time window conservatively when uncertainty crosses the boundary", () => {
  const a = reconcileTimestamp(anchors[0].source_time, anchors);
  const b = reconcileTimestamp(anchors[1].source_time, anchors);
  assert.equal(classifyTimeWindow(a, b), "uncertain");
  assert.equal(classifyTimeWindow(a, b, 60_050), "within");
  assert.equal(classifyTimeWindow(a, b, 59_950), "outside");
});

test("review preserves recorded time and keeps uncertain calibrated leads out of matches", async () => {
  const { reviewCase } = await import("../web/engine.mjs");
  const observations = {
    case_id: "clock-demo", evidence: [{ id: "A", source: "A" }, { id: "B", source: "B" }],
    events: [
      { id: "a", timestamp: anchors[0].source_time, description: "A",
        evidence_ids: ["A"], observation: { entity_id: "badge", site_id: "north" } },
      { id: "b", timestamp: anchors[1].source_time, description: "B",
        evidence_ids: ["B"], observation: { entity_id: "badge", site_id: "south" } }
    ], links: []
  };
  assert.equal(reviewCase(observations).correlations.length, 0);
  const ambiguous = reviewCase(observations, [
    { evidence_id: "A", anchors }, { evidence_id: "B", anchors }
  ]);
  assert.equal(ambiguous.timeline[0].timestamp_utc, "2026-12-11T14:00:01Z");
  assert.equal(ambiguous.timeline[0].clock.estimated_timestamp_utc, "2026-12-11T14:00:00.000Z");
  assert.equal(ambiguous.correlations.length, 0);
  assert.equal(ambiguous.uncertain_time_matches[0].reason, "uncertainty_crosses_window");

  const shifted = anchors.map(entry => ({
    ...entry, reference_time: new Date(Date.parse(entry.reference_time) - 100).toISOString()
  }));
  const confirmed = reviewCase(observations, [
    { evidence_id: "A", anchors }, { evidence_id: "B", anchors: shifted }
  ]);
  assert.equal(confirmed.correlations[0].delta_ms, 59_900);
  assert.equal(confirmed.uncertain_time_matches.length, 0);
  assert.equal(reviewCase(observations).timeline[0].clock, undefined);
});
