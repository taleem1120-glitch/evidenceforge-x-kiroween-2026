import { ingestEvidence } from "./ingestion.mjs";
import { importEvtxProjection, MAX_ORIGINAL_BYTES, MAX_PROJECTION_BYTES } from "./evtx-projection.mjs";
import { sha256Bytes } from "./hashing.mjs";

const VERSION = new TextEncoder().encode("EFX-ARCHIVE-1");
const EVTX_VERSION = new TextEncoder().encode("EFX-ARCHIVE-2");
const PREFIX_BYTES = VERSION.length + 16 + 12;
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 + 64 * 1024;
const MAX_EVTX_ARCHIVE_BYTES = MAX_ORIGINAL_BYTES + MAX_PROJECTION_BYTES + 64 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

async function keyFor(passphrase, salt, operation) {
  if (typeof passphrase !== "string" || passphrase.length < 16 || passphrase.length > 256) {
    throw Error("Use a passphrase of 16–256 characters");
  }
  const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2",
    false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 600_000, hash: "SHA-256" },
    material, { name: "AES-GCM", length: 256 }, false, [operation]);
}

export async function sealEvidenceArchive(batch, passphrase) {
  const { doc, originals, evtxProjection } = batch;
  const sources = doc.evidence.map(({ id, source, sha256, size_bytes }) =>
    ({ id, name: source, sha256, size: size_bytes }));
  const parts = sources.map(source => originals.get(source.id));
  if (parts.some((part, index) => !part || part.size !== sources[index].size)) {
    throw Error("Originals are missing or have changed size");
  }
  let archiveMetadata;
  if (doc.evidence.some(item => item.format === "evtx-projection")) {
    if (sources.length !== 1 || !evtxProjection || evtxProjection.size < 1 ||
        parts[0].size > MAX_ORIGINAL_BYTES || evtxProjection.size > MAX_PROJECTION_BYTES) {
      throw Error("EVTX original and projection must fit the archive size limit");
    }
    sources.push({ name: "projection.json", size: evtxProjection.size,
      sha256: await sha256Bytes(await evtxProjection.arrayBuffer()) });
    parts.push(evtxProjection);
    archiveMetadata = { kind: "evtx-projection", sources };
  } else {
    const acquisition = doc.custody_events[0];
    archiveMetadata = { actor: acquisition.actor, collectedAt: acquisition.timestamp, sources };
  }
  const metadata = encoder.encode(JSON.stringify(archiveMetadata));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, metadata.length);
  const plaintext = new Blob([length, metadata, ...parts]);
  const archiveSize = plaintext.size + PREFIX_BYTES + 16;
  const expanded = archiveMetadata.kind === "evtx-projection" && archiveSize > MAX_ARCHIVE_BYTES;
  if (archiveSize > (expanded ? MAX_EVTX_ARCHIVE_BYTES : MAX_ARCHIVE_BYTES)) {
    throw Error("Archive size limit exceeded");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const prefix = new Uint8Array(PREFIX_BYTES);
  prefix.set(expanded ? EVTX_VERSION : VERSION);
  prefix.set(salt, VERSION.length);
  prefix.set(iv, VERSION.length + salt.length);
  const key = await keyFor(passphrase, salt, "encrypt");
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: prefix }, key,
    await plaintext.arrayBuffer());
  return new Blob([prefix, encrypted], { type: "application/octet-stream" });
}

export async function openEvidenceArchive(blob, passphrase) {
  if (!blob || blob.size < PREFIX_BYTES + 20 || blob.size > MAX_EVTX_ARCHIVE_BYTES) {
    throw Error("Unsupported archive size");
  }
  const header = new Uint8Array(await blob.slice(0, VERSION.length).arrayBuffer());
  const expanded = EVTX_VERSION.every((byte, index) => header[index] === byte);
  if (!expanded && !VERSION.every((byte, index) => header[index] === byte)) {
    throw Error("Unsupported archive version");
  }
  if (!expanded && blob.size > MAX_ARCHIVE_BYTES) throw Error("Unsupported archive size");
  const raw = new Uint8Array(await blob.arrayBuffer());
  if (!header.every((byte, index) => raw[index] === byte)) throw Error("Unsupported archive version");
  const prefix = raw.subarray(0, PREFIX_BYTES);
  const salt = raw.subarray(VERSION.length, VERSION.length + 16);
  const iv = raw.subarray(VERSION.length + 16, PREFIX_BYTES);
  const key = await keyFor(passphrase, salt, "decrypt");
  let plaintext;
  try {
    plaintext = new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: prefix }, key, raw.subarray(PREFIX_BYTES)));
  } catch {
    throw Error("Archive authentication failed. Check the passphrase and archive integrity.");
  }
  const size = new DataView(plaintext.buffer).getUint32(0);
  let offset = 4 + size;
  if (!size || offset > plaintext.length) throw Error("Invalid archive metadata size");
  const metadata = JSON.parse(decoder.decode(plaintext.subarray(4, offset)));
  if (!Array.isArray(metadata?.sources) || !metadata.sources.length || metadata.sources.length > 16) {
    throw Error("Invalid archive source list");
  }
  const files = metadata.sources.map(source => {
    if (!source || typeof source.name !== "string" || !Number.isSafeInteger(source.size) ||
        source.size <= 0 || offset + source.size > plaintext.length) {
      throw Error("Invalid archive source metadata");
    }
    const bytes = plaintext.subarray(offset, offset + source.size);
    offset += source.size;
    return new File([bytes], source.name);
  });
  if (offset !== plaintext.length) throw Error("Unexpected archive data");
  if (metadata.kind === "evtx-projection") {
    if (files.length !== 2 ||
        await sha256Bytes(await files[1].arrayBuffer()) !== metadata.sources[1].sha256) {
      throw Error("Restored EVTX projection does not match archive metadata");
    }
    const restored = await importEvtxProjection(files[0], files[1], { fromArchive: true });
    if (restored.doc.evidence[0].sha256 !== metadata.sources[0].sha256) {
      throw Error("Restored original hash does not match archive metadata");
    }
    return restored;
  }
  if (expanded || metadata.kind !== undefined) throw Error("Unsupported archive source kind");
  const restored = await ingestEvidence(files, metadata);
  if (restored.doc.evidence.some((source, index) => source.sha256 !== metadata.sources[index].sha256)) {
    throw Error("Restored original hash does not match archive metadata");
  }
  return restored;
}
