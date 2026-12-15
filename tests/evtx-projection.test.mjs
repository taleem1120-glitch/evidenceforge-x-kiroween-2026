import assert from "node:assert/strict";
import test from "node:test";
import { importEvtxProjection } from "../web/evtx-projection.mjs";
import { openEvidenceArchive, sealEvidenceArchive } from "../web/evidence-archive.mjs";
import { reviewCase } from "../web/engine.mjs";
import { sha256Bytes } from "../web/hashing.mjs";

const raw = new Uint8Array(4096 + 65536);
raw.set([69, 108, 102, 70, 105, 108, 101, 0]);
raw.set([69, 108, 102, 67, 104, 110, 107, 0], 4096);
const fixture = new DataView(raw.buffer);
fixture.setUint32(4096 + 0x30, 512 + 28, true);
fixture.setUint32(4608, 0x2a2a, true);
fixture.setUint32(4612, 28, true);
fixture.setBigUint64(4616, 1n, true);
fixture.setUint32(4632, 28, true);
fixture.setBigUint64(4624, 116444736000000000n + BigInt(Date.parse("2026-12-11T12:03:04.123Z")) * 10000n, true);
const source = new File([raw], "synthetic.evtx");
const projection = async () => ({
  schema: "evidenceforge.evtx-event-projection.v1", sha256: await sha256Bytes(raw),
  size_bytes: source.size, file_dirty: false,
  records: [{ record_number: 1, byte_offset: 4608, timestamp_utc: "2026-12-11T12:03:04.123456+00:00", event_id: 42 }]
});
const json = value => new File([JSON.stringify(value)], "projection.json");

test("EVTX archive recovers the original and projection and rebuilds the verified timeline", async () => {
  const batch = await importEvtxProjection(source, json(await projection()));
  const passphrase = "synthetic-test-passphrase";
  const archive = await sealEvidenceArchive(batch, passphrase);
  const restored = await openEvidenceArchive(archive, passphrase);
  assert.deepEqual(restored.doc, batch.doc);
  assert.deepEqual(new Uint8Array(await restored.originals.values().next().value.arrayBuffer()), raw);
  assert.equal(await restored.evtxProjection.text(), await batch.evtxProjection.text());
  await assert.rejects(openEvidenceArchive(archive, "incorrect-test-passphrase"), /authentication failed/);
});

test("EVTX review archives the exact projection bytes that were validated", async () => {
  const accepted = json(await projection());
  const changed = json({ records: [] });
  const externalProjection = {
    size: accepted.size,
    arrayBuffer: () => accepted.arrayBuffer(),
    text: () => accepted.text(),
    slice: () => changed,
  };
  const batch = await importEvtxProjection(source, externalProjection);
  assert.equal(await batch.evtxProjection.text(), await accepted.text());
  const archive = await sealEvidenceArchive(batch, "synthetic-test-passphrase");
  const restored = await openEvidenceArchive(archive, "synthetic-test-passphrase");
  assert.deepEqual(restored.doc, batch.doc);
});

test("EVTX originals above the legacy archive limit round-trip without changing source bytes", async () => {
  const large = new Uint8Array(3 * 1024 * 1024);
  large.set(raw);
  const report = await projection();
  report.size_bytes = large.length;
  report.sha256 = await sha256Bytes(large);
  const batch = await importEvtxProjection(new File([large], "large.evtx"), json(report));
  const passphrase = "synthetic-test-passphrase";
  const archive = await sealEvidenceArchive(batch, passphrase);
  assert.equal(await archive.slice(0, 13).text(), "EFX-ARCHIVE-2");
  const restored = await openEvidenceArchive(archive, passphrase);
  assert.deepEqual(restored.doc, batch.doc);
  assert.deepEqual(new Uint8Array(await restored.originals.values().next().value.arrayBuffer()), large);
});

test("EVTX projection verifies source bytes and preserves original precision without inferring correlations", async () => {
  const report = await importEvtxProjection(source, json(await projection()));
  const event = report.doc.events[0];
  assert.equal(event.timestamp, "2026-12-11T12:03:04.123Z");
  assert.equal(event.provenance.timestamp_as_recorded, "2026-12-11T12:03:04.123456+00:00");
  assert.equal(event.provenance.native_filetime_100ns, fixture.getBigUint64(4624, true).toString());
  assert.equal(event.provenance.parse_confidence, "external_projection_unverified");
  assert.equal(reviewCase(report.doc).correlations.length, 0);
  assert.deepEqual(new Uint8Array(await report.originals.values().next().value.arrayBuffer()), raw);
});

test("EVTX projection rejects altered originals, duplicate offsets and nonnumeric data", async () => {
  const report = await projection();
  const altered = raw.slice();
  altered[altered.length - 1] ^= 1;
  await assert.rejects(importEvtxProjection(new File([altered], "synthetic.evtx"), json(report)), /SHA-256/);
  await assert.rejects(importEvtxProjection(source, json({
    ...report, records: [report.records[0], { ...report.records[0], record_number: 2 }]
  })), /record number, offset/);
  report.records[0].numeric_event_data = { Count: "<script>" };
  await assert.rejects(importEvtxProjection(source, json(report)), /numeric payload/);
});

test("EVTX projection rejects record identifiers inconsistent with native source bytes", async () => {
  const report = await projection();
  report.records[0].record_number = 2;
  await assert.rejects(importEvtxProjection(source, json(report)), /native EVTX record/);
});

test("EVTX projection rejects records outside the used chunk area", async () => {
  const clipped = raw.slice();
  new DataView(clipped.buffer).setUint32(4096 + 0x30, 512, true);
  const report = await projection();
  report.sha256 = await sha256Bytes(clipped);
  await assert.rejects(
    importEvtxProjection(new File([clipped], "synthetic.evtx"), json(report)),
    /invalid native EVTX record boundary/,
  );
});


test("EVTX timeline rejects altered projection times and uses the native clock at display resolution", async () => {
  const report = await projection();
  report.records[0].timestamp_utc = "2026-12-11T12:04:04.123456+00:00";
  await assert.rejects(importEvtxProjection(source, json(report)), /native EVTX timestamp/);
  report.records[0].timestamp_utc = "2026-12-11T12:03:04.124001+00:00";
  const { doc } = await importEvtxProjection(source, json(report));
  assert.equal(doc.events[0].timestamp, "2026-12-11T12:03:04.123Z");
  assert.equal(doc.events[0].provenance.timestamp_as_recorded, report.records[0].timestamp_utc);
});

test("EVTX import rejects ambiguous projection members before accepting evidence", async () => {
  const valid = JSON.stringify(await projection());
  const ambiguous = [
    valid.replace('"event_id":42', '"event_id":1,"event_id":42'),
    valid.replace('"event_id":42', '"event_id":1,"event_\\u0069d":42'),
    valid.replace('"file_dirty":false', '"file_dirty":true,"file_dirty":false'),
    valid.replace('"event_id":42', '"event_id":42,"numeric_event_data":{"Count":1,"Count":2}'),
  ];
  for (const text of ambiguous) {
    await assert.rejects(importEvtxProjection(source, new File([text], "projection.json")), /duplicate object members/);
  }
  const accepted = await importEvtxProjection(source, new File([valid], "projection.json"));
  assert.equal(accepted.doc.events[0].provenance.event_id, 42);
});
