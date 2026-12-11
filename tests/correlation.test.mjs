import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { reviewCase } from "../web/engine.mjs";
import { verifyFile } from "../web/hashing.mjs";
import { auditCustody } from "../web/custody.mjs";

const load = () => JSON.parse(readFileSync(new URL("../demo/loading-dock.json", import.meta.url)));

test("orders whole and fractional timestamps and explains the cross-root location conflict", () => {
  const doc = load();
  const output = reviewCase(doc);
  assert.deepEqual(output.timeline.map(event => event.id),
    ["ACCESS-A", "EXCERPT-A", "DISPATCH-B", "DISPATCH-A"]);
  assert.deepEqual(output.correlations, [{
    kind: "nearby_different_sites",
    entity_id: "BADGE-42",
    event_ids: ["EXCERPT-A", "DISPATCH-B"],
    site_ids: ["GATE-A", "GATE-B"],
    evidence_ids: [["ACCESS-COPY"], ["DISPATCH"]],
    root_evidence_ids: ["ACCESS", "DISPATCH"],
    delta_ms: 19_999
  }]);
  assert.deepEqual(reviewCase({ ...doc, events: doc.events.toReversed() }).correlations,
    output.correlations);
});

test("distinguishes same-site observations and filters coincident different entities", () => {
  const doc = load();
  doc.events[0].observation.site_id = "GATE-A";
  doc.events[3].timestamp = "2026-12-11T14:00:10Z";
  assert.deepEqual(reviewCase(doc).correlations.map(item => item.kind), ["nearby_same_site"]);
});

test("filters distant observations and ignores mixed-root observations", () => {
  const doc = load();
  doc.events[0].timestamp = "2026-12-11T14:01:01Z";
  assert.deepEqual(reviewCase(doc).correlations, []);
  doc.events[0].timestamp = "2026-12-11T14:00:20Z";
  doc.events[0].evidence_ids.push("ACCESS");
  assert.deepEqual(reviewCase(doc).correlations, []);
});

test("rejects an incomplete location claim", () => {
  const doc = load();
  delete doc.events[0].observation.site_id;
  assert.throws(() => reviewCase(doc), /requires entity_id and site_id/);
});

test("verifies both source originals and reports missing custody documentation", async () => {
  const doc = load();
  for (const [index, name] of [[0, "badge-controller.csv"], [2, "dispatch-journal.jsonl"]]) {
    const original = readFileSync(new URL(`../demo/${name}`, import.meta.url));
    const expected = doc.evidence[index].sha256;
    assert.equal((await verifyFile(new Blob([original]), expected)).status, "match");
    assert.equal((await verifyFile(new Blob([original, "\n"]), expected)).status, "mismatch");
  }
  assert.ok(auditCustody(doc).findings.some(finding =>
    finding.code === "NO_CUSTODY_EVENTS" && finding.evidence_id === "DISPATCH"));
});
