import { normalizeTime } from "./engine.mjs";
import { sha256Bytes } from "./hashing.mjs";

const SCHEMA = "evidenceforge.evtx-event-projection.v1";
const MAX_ORIGINAL_BYTES = 32 * 1024 * 1024;
const MAX_PROJECTION_BYTES = 4 * 1024 * 1024;
const MAX_RECORDS = 5000;
const HEX = /^[a-f0-9]{64}$/;
const EVTX_MAGIC = Uint8Array.of(69, 108, 102, 70, 105, 108, 101, 0);

export async function importEvtxProjection(original, projection) {
  if (!original || !/\.evtx$/i.test(original.name) || original.name.length > 250 ||
      original.size < 4096 || original.size > MAX_ORIGINAL_BYTES) {
    throw Error("Select an original EVTX file between 4 KiB and 32 MiB");
  }
  if (!projection || projection.size < 1 || projection.size > MAX_PROJECTION_BYTES) {
    throw Error("Select a projection JSON file up to 4 MiB");
  }
  const document = JSON.parse(await projection.text());
  if (document?.schema !== SCHEMA || typeof document.sha256 !== "string" || !HEX.test(document.sha256) ||
      typeof document.file_dirty !== "boolean" || document.size_bytes !== original.size ||
      !Array.isArray(document.records) || !document.records.length ||
      document.records.length > MAX_RECORDS) {
    throw Error("Invalid EVTX projection envelope or record count");
  }
  const bytes = await original.arrayBuffer();
  const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, EVTX_MAGIC.length));
  if (bytes.byteLength !== original.size || !EVTX_MAGIC.every((byte, index) => header[index] === byte)) {
    throw Error("Invalid EVTX original file signature or size");
  }
  const sha256 = await sha256Bytes(bytes);
  if (sha256 !== document.sha256) throw Error("EVTX original SHA-256 does not match the projection");
  const id = `sha256:${sha256}`;
  const sequences = new Set();
  let priorOffset = 0;
  const events = document.records.map(record => {
    if (!record || !Number.isSafeInteger(record.record_number) || record.record_number < 1 ||
        sequences.has(record.record_number) || !Number.isSafeInteger(record.byte_offset) ||
        record.byte_offset < 4608 || record.byte_offset <= priorOffset || record.byte_offset > original.size - 28 ||
        !Number.isInteger(record.event_id) || record.event_id < 0 || record.event_id > 65535 ||
        typeof record.timestamp_utc !== "string" || !/(Z|\+00:00)$/.test(record.timestamp_utc)) {
      throw Error("Invalid EVTX record number, offset, event ID or timestamp");
    }
    sequences.add(record.record_number);
    priorOffset = record.byte_offset;
    // The timeline normalizes at millisecond resolution. Keep source precision in the export.
    const timestamp = normalizeTime(record.timestamp_utc.replace(/(\.\d{3})\d{1,3}(?=Z|\+00:00$)/, "$1"));
    const payload = record.numeric_event_data;
    if (payload !== undefined && (!payload || Array.isArray(payload) || typeof payload !== "object" ||
        Object.keys(payload).length > 16 || Object.entries(payload).some(([field, value]) =>
          !/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(field) || !Number.isSafeInteger(value)))) {
      throw Error("Invalid EVTX numeric payload");
    }
    return {
      id: `${id}:${record.record_number}`,
      timestamp,
      description: `Windows event ${record.event_id} (record ${record.record_number})`,
      evidence_ids: [id],
      provenance: { source_record: record.record_number, byte_offset: record.byte_offset,
        timestamp_as_recorded: record.timestamp_utc, event_id: record.event_id,
        ...(payload === undefined ? {} : { numeric_event_data: payload }),
        parse_confidence: "external_projection_unverified" }
    };
  });
  return {
    doc: { case_id: "evtx-projection-review", evidence: [{ id, source: original.name, sha256,
      format: "evtx-projection", size_bytes: original.size, file_dirty: document.file_dirty }],
    events, links: [], custody_events: [] },
    originals: new Map([[id, new Blob([bytes])]])
  };
}
