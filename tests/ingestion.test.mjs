import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { reviewCase } from "../web/engine.mjs";
import { ingestEvidence } from "../web/ingestion.mjs";
import { verifyFile } from "../web/hashing.mjs";

const metadata = { actor: "Test investigator", collectedAt: "2026-12-11T16:00:00Z" };
const record = { timestamp: "2026-12-11T14:00:00Z", badge: "BADGE-42", site: "GATE-A" };
const file = (name, bytes) => new File([bytes], name);
const json = (...records) => file("source.json", JSON.stringify(records));

test("original CSV and JSONL produce a traced lead and preserve exact bytes", async () => {
  const files = await Promise.all(["badge-controller.csv", "dispatch-journal.jsonl"].map(async name =>
    file(name, await readFile(new URL(`../demo/${name}`, import.meta.url)))));
  const batch = await ingestEvidence(files, metadata);
  const reviewed = reviewCase(batch.doc);
  assert.equal(reviewed.timeline.length, 3);
  assert.equal(reviewed.correlations[0].delta_ms, 20_000);
  assert.equal(batch.doc.custody_events[0].attribution, "operator_entered");
  for (const [i, evidence] of batch.doc.evidence.entries()) {
    const original = batch.originals.get(evidence.id);
    assert.deepEqual(await original.arrayBuffer(), await files[i].arrayBuffer());
    assert.equal((await verifyFile(original, evidence.sha256)).status, "match");
    assert.equal((await verifyFile(new Blob([original, "\n"]), evidence.sha256)).status, "mismatch");
  }
});

test("handles quoted CSV fields, UTF-8 and JSON-lines event logs", async () => {
  const csv = file("input.csv", 'timestamp,badge,site\r\n2026-12-11T14:00:00Z,"A,1","GATE ""شرق"""\r\n');
  const log = file("input.log", JSON.stringify({ ...record, badge: "A,1" }));
  const { doc } = await ingestEvidence([csv, log], metadata);
  assert.equal(doc.events[0].observation.site_id, 'GATE "شرق"');
  assert.equal(reviewCase(doc).correlations[0].delta_ms, 0);
});

test("rejects missing metadata, malformed inputs and unsupported formats", async () => {
  for (const input of [
    file("bad.csv", 'timestamp,badge,site\n"unterminated,b,g'),
    file("bad.csv", 'timestamp,badge,site,site\n2026-12-11T14:00:00Z,b,g,g'),
    file("bad.csv", 'timestamp,badge,site\n2026-12-11T14:00:00Z,b,g,'),
    file("bad.jsonl", JSON.stringify(record) + "\n{"),
    file("bad.json", new Uint8Array([255])),
    file("bad.evtx", JSON.stringify([record])),
    json({ ...record, site: undefined }),
    json({ ...record, timestamp: "2026-02-30T14:00:00Z" }),
    json({ ...record, timestamp: "2026-12-11T14:00:00" })
  ]) await assert.rejects(ingestEvidence([input], metadata));
  await assert.rejects(ingestEvidence([json(record)], { actor: "" }), /actor/);
});

test("rejects duplicate original bytes and duplicate observations across time offsets", async () => {
  await assert.rejects(ingestEvidence([json(record), json(record)], metadata), /Duplicate original/);
  const sameTime = { ...record, timestamp: "2026-12-11T17:00:00+03:00" };
  await assert.rejects(ingestEvidence([json(record, sameTime)], metadata), /Duplicate observation/);
});

test("preserves source timestamps and leaves possible clock drift uncorrected", async () => {
  const drift = { ...record, site: "GATE-B", timestamp: "2026-12-11T17:01:01+03:00" };
  const { doc } = await ingestEvidence([json(record), json(drift)], metadata);
  assert.equal(doc.events[1].provenance.timestamp_as_recorded, drift.timestamp);
  assert.equal(reviewCase(doc).correlations.length, 0);
});

test("rejects oversized payloads and keeps markup and prototype keys inert", async () => {
  const markup = '<img src=x onerror="throw 1">';
  const input = file("metadata.json", JSON.stringify([{ ...record, site: markup }])
    .replace("}]"," ,\"__proto__\":{\"polluted\":true}}]"));
  const { doc } = await ingestEvidence([input], metadata);
  assert.equal(doc.events[0].observation.site_id, markup);
  assert.equal({}.polluted, undefined);
  await assert.rejects(ingestEvidence([file("huge.json", "x".repeat(2 * 1024 * 1024 + 1))], metadata), /2 MiB/);
});

test("text log messages retain original bytes and never infer observations", async () => {
  const payload = "2026-12-11T17:00:00+03:00 BADGE-42 at GATE-B <b>reported</b>\n";
  const batch = await ingestEvidence([file("operator.log", payload), json(record)], metadata);
  const [line] = batch.doc.events;
  assert.equal(line.description, "BADGE-42 at GATE-B <b>reported</b>");
  assert.equal(line.provenance.parse_confidence, "timestamp_only");
  assert.equal(line.observation, undefined);
  assert.equal(reviewCase(batch.doc).correlations.length, 0);
  assert.equal(await batch.originals.get(batch.doc.evidence[0].id).text(), payload);
});

test("rejects ambiguous text timestamps, controls, and mixed structured logs", async () => {
  for (const [payload, expected] of [
    ["Dec 11 14:00:00 server event", /explicit timezone/],
    ["2026-12-11T14:00:00Z message\0", /printable message/],
    ["2026-12-11T14:00:00Z first\n2026-12-11T17:00:00+03:00 first", /Duplicate observation/],
    [JSON.stringify(record) + "\n2026-12-11T14:00:01Z message", SyntaxError]
  ]) await assert.rejects(ingestEvidence([file("mixed.log", payload)], metadata), expected);
});
