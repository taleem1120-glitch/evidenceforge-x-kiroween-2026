import { normalizeTime } from "./engine.mjs";
import { sha256Bytes } from "./hashing.mjs";
import { parseProjectionJson } from "./strict-projection-json.mjs";

const SCHEMA = "evidenceforge.evtx-event-projection.v1";
export const MAX_ORIGINAL_BYTES = 32 * 1024 * 1024;
export const MAX_PROJECTION_BYTES = 4 * 1024 * 1024;
const MAX_RECORDS = 5000;
const HEX = /^[a-f0-9]{64}$/;
const EVTX_MAGIC = Uint8Array.of(69, 108, 102, 70, 105, 108, 101, 0);

const FILE_HEADER_BYTES = 4096;
const CHUNK_BYTES = 65536;
const CHUNK_HEADER_BYTES = 512;
const CHUNK_FREE_SPACE_OFFSET = 0x30;
const MIN_RECORD_BYTES = 28;
const UNIX_EPOCH_FILETIME = 116444736000000000n;
const FILETIME_TICKS_PER_MS = 10000n;
// Little-endian words for the native chunk signature "ElfChnk\0".
const CHUNK_MAGIC_FIRST = 0x43666c45;
const CHUNK_MAGIC_SECOND = 0x006b6e68;

function nativeRecordEnd(data, offset, number) {
  const chunk = FILE_HEADER_BYTES + Math.floor((offset - FILE_HEADER_BYTES) / CHUNK_BYTES) * CHUNK_BYTES;
  const chunkEnd = Math.min(data.byteLength, chunk + CHUNK_BYTES);
  if (offset < chunk + CHUNK_HEADER_BYTES || offset + MIN_RECORD_BYTES > chunkEnd ||
      data.getUint32(chunk, true) !== CHUNK_MAGIC_FIRST || data.getUint32(chunk + 4, true) !== CHUNK_MAGIC_SECOND ||
      data.getUint32(offset, true) !== 0x2a2a || data.getBigUint64(offset + 8, true) !== BigInt(number)) {
    throw Error("Projection does not match the native EVTX record header");
  }
  const length = data.getUint32(offset + 4, true);
  const usedEnd = chunk + data.getUint32(chunk + CHUNK_FREE_SPACE_OFFSET, true);
  if (usedEnd > chunkEnd || length < MIN_RECORD_BYTES || offset + length > usedEnd ||
      data.getUint32(offset + length - 4, true) !== length) {
    throw Error("Projection points to an invalid native EVTX record boundary");
  }
  return offset + length;
}

export async function importEvtxProjection(original, projection, { fromArchive = false } = {}) {
  if (!original || !/\.evtx$/i.test(original.name) || original.name.length > 250 ||
      original.size < 4096 || original.size > MAX_ORIGINAL_BYTES) {
    throw Error("Select an original EVTX file between 4 KiB and 32 MiB");
  }
  if (!projection || projection.size < 1 || projection.size > MAX_PROJECTION_BYTES) {
    throw Error("Select a projection JSON file up to 4 MiB");
  }
  const projectionBytes = await projection.arrayBuffer();
  if (projectionBytes.byteLength !== projection.size || projectionBytes.byteLength > MAX_PROJECTION_BYTES) {
    throw Error("EVTX projection changed size during input");
  }
  const document = parseProjectionJson(new TextDecoder("utf-8", { fatal: true }).decode(projectionBytes));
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
  const native = new DataView(bytes);
  let priorEnd = 0;
  const events = document.records.map(record => {
    if (!record || !Number.isSafeInteger(record.record_number) || record.record_number < 1 ||
        sequences.has(record.record_number) || !Number.isSafeInteger(record.byte_offset) ||
        record.byte_offset < 4608 || record.byte_offset < priorEnd || record.byte_offset > original.size - 28 ||
        !Number.isInteger(record.event_id) || record.event_id < 0 || record.event_id > 65535 ||
        typeof record.timestamp_utc !== "string" || !/(Z|\+00:00)$/.test(record.timestamp_utc)) {
      throw Error("Invalid EVTX record number, offset, event ID or timestamp");
    }
    sequences.add(record.record_number);
    priorEnd = nativeRecordEnd(native, record.byte_offset, record.record_number);
    // The timeline normalizes at millisecond resolution. Keep source precision in the export.
    const projectedTime = normalizeTime(record.timestamp_utc.replace(/(\.\d{3})\d{1,3}(?=Z|\+00:00$)/, "$1"));
    const nativeFiletime = native.getBigUint64(record.byte_offset + 16, true);
    const ticks = nativeFiletime - UNIX_EPOCH_FILETIME;
    const remainder = ticks % FILETIME_TICKS_PER_MS;
    const nativeMillis = Number(ticks / FILETIME_TICKS_PER_MS - (remainder < 0n ? 1n : 0n));
    // The Python extractor rounds FILETIME to microseconds. It can cross a millisecond boundary.
    if (Math.abs(Date.parse(projectedTime) - nativeMillis) > 1) {
      throw Error("Projection does not match the native EVTX timestamp");
    }
    const timestamp = new Date(nativeMillis).toISOString().replace(".000Z", "Z");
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
        timestamp_as_recorded: record.timestamp_utc,
        native_filetime_100ns: nativeFiletime.toString(), event_id: record.event_id,
        ...(payload === undefined ? {} : { numeric_event_data: payload }),
        parse_confidence: "external_projection_unverified" }
    };
  });
  return {
    doc: { case_id: "evtx-projection-review", evidence: [{ id, source: original.name, sha256,
      format: "evtx-projection", size_bytes: original.size, file_dirty: document.file_dirty }],
    events, links: [], custody_events: [] },
    // Archives supply an immutable in-memory File. Snapshot files selected from disk.
    originals: new Map([[id, fromArchive ? original.slice() : new Blob([bytes])]]),
    evtxProjection: new Blob([projectionBytes])
  };
}
