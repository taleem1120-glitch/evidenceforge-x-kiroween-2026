import { normalizeTime } from "./engine.mjs";
import { sha256Bytes } from "./hashing.mjs";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS = 5000;
const FIELDS = ["timestamp", "badge", "site"];
const decoder = new TextDecoder("utf-8", { fatal: true });

function csvRecords(text) {
  const records = [];
  const field = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|\n|$)/gy;
  let row = [];
  while (field.lastIndex < text.length) {
    const match = field.exec(text);
    if (!match) throw Error("Invalid CSV quoting or delimiter");
    const value = match[1];
    row.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    if (match[2] === ",") {
      if (field.lastIndex === text.length) row.push("");
      else continue;
    }
    records.push(row);
    row = [];
    if (records.length > MAX_RECORDS + 1) throw Error("Too many CSV records");
  }
  const header = records.shift();
  if (!header || new Set(header).size !== header.length ||
      !FIELDS.every(key => header.includes(key))) {
    throw Error("CSV requires unique headers including timestamp, badge and site");
  }
  return records.map(columns => {
    if (columns.length !== header.length) throw Error("CSV row width differs from header");
    return Object.fromEntries(header.map((name, index) => [name, columns[index]]));
  });
}

function textRecord(line, number) {
  // Only a leading timestamp followed by a message is recognized.
  const match = /^(\S+) +([^\u0000-\u001f\u007f]{1,1000})$/u.exec(line);
  if (!match) throw Error(`Log line ${number} requires a timestamp and a printable message`);
  const [, timestamp, message] = match;
  try {
    normalizeTime(timestamp);
  } catch {
    throw Error(`Log line ${number} requires a valid timestamp with an explicit timezone`);
  }
  return { timestamp, message, parse_confidence: "timestamp_only" };
}

const isTextLog = (text, format) => format === "txt" ||
  (format === "log" && !text.trimStart().startsWith("{"));

function decodeRecords(text, format) {
  if (format === "csv") return csvRecords(text);
  if (format === "json") return JSON.parse(text);
  if (format === "jsonl" || format === "log" || format === "txt") {
    const lines = text.replace(/\r?\n$/, "").split(/\r?\n/, MAX_RECORDS + 1);
    if (lines.length > MAX_RECORDS) throw Error("Too many log records");
    return isTextLog(text, format) ? lines.map((line, index) => textRecord(line, index + 1))
      : lines.map(line => JSON.parse(line));
  }
  throw Error("Supported formats are CSV, JSON arrays, JSONL and timestamped text logs");
}

export async function ingestEvidence(files, { actor, collectedAt = new Date().toISOString() }) {
  if (typeof actor !== "string" || !actor.trim() || actor.length > 240) {
    throw Error("An acquisition actor label is required");
  }
  const timestamp = normalizeTime(collectedAt);
  if (files.length < 1 || files.length > 16) throw Error("Select 1–16 evidence files");
  if (files.some(file => !Number.isSafeInteger(file.size) || file.size <= 0) ||
      files.reduce((size, file) => size + file.size, 0) > MAX_BYTES) {
    throw Error("Select nonempty files totaling at most 2 MiB");
  }
  const originals = new Map();
  const doc = { case_id: "imported-evidence", evidence: [], events: [], links: [], custody_events: [] };
  for (const file of files) {
    if (typeof file.name !== "string" || !file.name.trim() || file.name.length > 250) {
      throw Error("Valid source filename required");
    }
    const format = file.name.split(".").at(-1).toLowerCase();
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength !== file.size) throw Error("Source size changed during read");
    const sha256 = await sha256Bytes(bytes);
    const id = `sha256:${sha256}`;
    if (originals.has(id)) throw Error("Duplicate original bytes");
    const text = decoder.decode(bytes);
    const rows = decodeRecords(text, format);
    const timestampOnly = isTextLog(text, format);
    if (!Array.isArray(rows) || !rows.length || rows.length > MAX_RECORDS - doc.events.length) {
      throw Error("Expected a nonempty collection of at most 5,000 total records");
    }
    const seen = new Set();
    for (const [index, row] of rows.entries()) {
      if (!timestampOnly && (!row || typeof row !== "object" ||
          !FIELDS.every(key => Object.hasOwn(row, key) && typeof row[key] === "string" &&
            row[key].trim() && row[key].length <= 200))) {
        throw Error(`Record ${index + 1} requires timestamp, badge and site strings`);
      }
      const normalized = normalizeTime(row.timestamp);
      const key = JSON.stringify(timestampOnly ? [normalized, row.message] : [normalized, row.badge, row.site]);
      if (seen.has(key)) throw Error(`Duplicate observation in source at record ${index + 1}`);
      seen.add(key);
      doc.events.push({
        id: `${id}:${index + 1}`,
        timestamp: row.timestamp,
        description: timestampOnly ? row.message : `Badge ${row.badge} reported at ${row.site}`,
        evidence_ids: [id],
        ...(timestampOnly ? {} : { observation: { entity_id: row.badge, site_id: row.site } }),
        provenance: { source_record: index + 1, timestamp_as_recorded: row.timestamp,
          parse_confidence: timestampOnly ? "timestamp_only" : "structured_fields" }
      });
    }
    originals.set(id, new Blob([bytes]));
    doc.evidence.push({ id, source: file.name, sha256, format, size_bytes: bytes.byteLength,
      record_count: rows.length });
    doc.custody_events.push({ id: `import:${sha256}`, evidence_id: id, action: "collected",
      actor: actor.trim(), timestamp, method: "browser_local_import",
      attribution: "operator_entered" });
  }
  return { doc, originals };
}
