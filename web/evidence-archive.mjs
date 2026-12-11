import { ingestEvidence } from "./ingestion.mjs";

const VERSION = new TextEncoder().encode("EFX-ARCHIVE-1");
const PREFIX_BYTES = VERSION.length + 16 + 12;
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 + 64 * 1024;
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
  const { doc, originals } = batch;
  const acquisition = doc.custody_events[0];
  const sources = doc.evidence.map(({ id, source, sha256, size_bytes }) =>
    ({ id, name: source, sha256, size: size_bytes }));
  const metadata = encoder.encode(JSON.stringify({
    actor: acquisition.actor, collectedAt: acquisition.timestamp, sources
  }));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, metadata.length);
  const parts = sources.map(source => originals.get(source.id));
  if (parts.some((part, index) => !part || part.size !== sources[index].size)) {
    throw Error("Originals are missing or have changed size");
  }
  const plaintext = new Blob([length, metadata, ...parts]);
  if (plaintext.size + PREFIX_BYTES + 16 > MAX_ARCHIVE_BYTES) throw Error("Archive size limit exceeded");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const prefix = new Uint8Array(PREFIX_BYTES);
  prefix.set(VERSION);
  prefix.set(salt, VERSION.length);
  prefix.set(iv, VERSION.length + salt.length);
  const key = await keyFor(passphrase, salt, "encrypt");
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: prefix }, key,
    await plaintext.arrayBuffer());
  return new Blob([prefix, encrypted], { type: "application/octet-stream" });
}

export async function openEvidenceArchive(blob, passphrase) {
  if (!blob || blob.size < PREFIX_BYTES + 20 || blob.size > MAX_ARCHIVE_BYTES) {
    throw Error("Unsupported archive size");
  }
  const raw = new Uint8Array(await blob.arrayBuffer());
  if (!VERSION.every((byte, index) => raw[index] === byte)) throw Error("Unsupported archive version");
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
  const restored = await ingestEvidence(files, metadata);
  if (restored.doc.evidence.some((source, index) => source.sha256 !== metadata.sources[index].sha256)) {
    throw Error("Restored original hash does not match archive metadata");
  }
  return restored;
}
