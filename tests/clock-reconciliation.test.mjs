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
