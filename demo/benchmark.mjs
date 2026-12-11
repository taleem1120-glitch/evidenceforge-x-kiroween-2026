import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { reviewCase } from "../web/engine.mjs";

// Scenario labels describe review eligibility under the published rule.
const scenarios = [
  { label: "same site at inclusive boundary", gap: 60_000, sameSite: true, expectConflict: false },
  { label: "different sites at inclusive boundary", gap: 60_000, expectConflict: true },
  { label: "different sites one millisecond outside", gap: 60_001, expectConflict: false },
  { label: "different entities at the same time", gap: 0, otherEntity: true, expectConflict: false },
  { label: "derivative of the first source", gap: 1, derivative: true, expectConflict: false },
  { label: "mixed provenance", gap: 1, mixed: true, expectConflict: false },
  { label: "different sites at equal times", gap: 0, expectConflict: true },
  { label: "different sites one millisecond inside", gap: 59_999, expectConflict: true }
];
const epoch = Date.UTC(2026, 11, 11, 14);
const evidence = [{ id: "A", source: "Access" }, { id: "B", source: "Dispatch" }];
const event = (id, gap, site, ids, entity = "badge-01") => ({
  id, timestamp: new Date(epoch + gap).toISOString(),
  description: "Synthetic observation", evidence_ids: ids,
  observation: { entity_id: entity, site_id: site }
});
const score = (truth, actual) => {
  const tp = truth.filter((v, i) => v && actual[i]).length;
  const fp = truth.filter((v, i) => !v && actual[i]).length;
  const fn = truth.filter((v, i) => v && !actual[i]).length;
  const tn = truth.length - tp - fp - fn;
  return { tp, fp, fn, tn, precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp / (tp + fn), f1: 2 * tp / (2 * tp + fp + fn) };
};
const results = scenarios.map(s => {
  const source = s.mixed ? ["A", "B"] : [s.derivative ? "COPY" : "B"];
  const doc = { case_id: s.label, links: [],
    evidence: [...evidence, { id: "COPY", source: "Excerpt", derived_from: "A" }],
    events: [event("01", 0, "north", ["A"]),
      event("02", s.gap, s.sameSite ? "north" : "south", source,
        s.otherEntity ? "badge-02" : "badge-01")].reverse() };
  const report = reviewCase(doc);
  return { scenario: s.label, expected: s.expectConflict,
    actual: report.correlations.some(x => x.kind === "nearby_different_sites"),
    declaredOnly: report.contradictions.length > 0 };
});
const truth = results.map(r => r.expected);
const maxCase = { case_id: "scale", evidence, links: [],
  events: Array.from({ length: 5000 }, (_, i) =>
    event(String(i).padStart(4, "0"), i, i % 2 ? "north" : "south", [i % 2 ? "A" : "B"])) };
reviewCase(maxCase);
const samples = Array.from({ length: 9 }, () => {
  const start = performance.now();
  assert.equal(reviewCase(maxCase).correlations.length, 4999);
  return performance.now() - start;
}).sort((a, b) => a - b);
console.log(JSON.stringify({ scope: "synthetic rule conformance", results,
  candidate: score(truth, results.map(r => r.actual)),
  declaredOnlyBaseline: score(truth, results.map(r => r.declaredOnly)),
  scale: { events: 5000, repetitions: samples.length, median_ms: +samples[4].toFixed(2) }
}, null, 2));
assert.deepEqual(results.map(r => r.actual), truth);
