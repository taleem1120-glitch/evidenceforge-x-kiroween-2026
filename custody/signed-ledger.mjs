import { createPrivateKey, createPublicKey, createHash, sign, verify } from "node:crypto";

const SCHEMA = "evidenceforge.signed-custody.v1";
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const ROLES = new Map([
  ["collector", new Set(["collected", "transferred"])],
  ["custodian", new Set(["received", "stored", "released"])],
  ["examiner", new Set(["examined"])]
]);
const isId = value => typeof value === "string" && ID.test(value);
const isHash = value => typeof value === "string" && HASH.test(value);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function custodyKeyId(key) {
  const publicKey = key?.type === "public" ? key : createPublicKey(key);
  if (publicKey.asymmetricKeyType !== "ed25519") throw Error("Custody keys must use Ed25519");
  return digest(publicKey.export({ type: "spki", format: "der" }));
}

function canonical(entry) {
  return Buffer.from(JSON.stringify([
    SCHEMA, entry.case_id, entry.sequence, entry.previous, entry.key_id, entry.operator_id,
    entry.action, entry.evidence_sha256, entry.timestamp_utc
  ]), "utf8");
}

function trustedKeys(registry, caseId) {
  if (!isId(caseId) || !Array.isArray(registry) || registry.length > 1000) {
    throw Error("Invalid case or operator registry");
  }
  const keys = new Map();
  for (const registration of registry) {
    if (!registration || registration.case_id !== caseId) continue;
    if (!isId(registration.operator_id) || !ROLES.has(registration.role)) {
      throw Error("Invalid trusted operator registration");
    }
    const key = createPublicKey(registration.public_key_pem);
    const id = custodyKeyId(key);
    if (keys.has(id)) throw Error("Duplicate trusted custody key");
    keys.set(id, { ...registration, key });
  }
  return keys;
}

function checkRecord(entry, caseId, sequence, previous, keys) {
  if (!entry || Object.keys(entry).length !== 10 || entry.schema !== SCHEMA ||
      entry.case_id !== caseId || entry.sequence !== sequence || entry.previous !== previous ||
      !isHash(entry.key_id) || !isHash(entry.evidence_sha256) ||
      typeof entry.timestamp_utc !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.timestamp_utc) ||
      new Date(entry.timestamp_utc).toISOString() !== entry.timestamp_utc) {
    throw Error("Invalid custody record or chain link");
  }
  const operator = keys.get(entry.key_id);
  if (!operator || operator.operator_id !== entry.operator_id ||
      !ROLES.get(operator.role).has(entry.action)) {
    throw Error("Custody identity or action is unauthorized for this case");
  }
  return operator;
}

function recordHash(entry) {
  return digest(Buffer.concat([canonical(entry), Buffer.from(entry.signature, "base64url")]));
}

function walk(entries, caseId, keys) {
  if (!Array.isArray(entries) || entries.length > 5000) throw Error("Invalid custody chain length");
  let previous = null;
  const collected = new Set();
  for (const [index, entry] of entries.entries()) {
    const operator = checkRecord(entry, caseId, index + 1, previous, keys);
    if (typeof entry.signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(entry.signature)) {
      throw Error("Invalid custody signature encoding");
    }
    const signature = Buffer.from(entry.signature, "base64url");
    if (signature.toString("base64url") !== entry.signature ||
        !verify(null, canonical(entry), operator.key, signature)) throw Error("Invalid custody signature");
    if (entry.action === "collected") {
      if (collected.has(entry.evidence_sha256)) throw Error("Repeated evidence collection");
      collected.add(entry.evidence_sha256);
    } else if (!collected.has(entry.evidence_sha256)) throw Error("Evidence custody begins with collection");
    previous = recordHash(entry);
  }
  return { previous, collected };
}

export function appendCustody(entries, { case_id, action, evidence_sha256, timestamp_utc }, privateKey, registry) {
  const keys = trustedKeys(registry, case_id);
  const state = walk(entries, case_id, keys);
  if (entries.length >= 5000) throw Error("Custody chain is full");
  const key = privateKey?.type === "private" ? privateKey : createPrivateKey(privateKey);
  const keyId = custodyKeyId(key);
  const entry = { schema: SCHEMA, case_id, sequence: entries.length + 1, previous: state.previous,
    key_id: keyId, operator_id: keys.get(keyId)?.operator_id, action, evidence_sha256,
    timestamp_utc, signature: "" };
  checkRecord(entry, case_id, entry.sequence, entry.previous, keys);
  if (state.collected.has(evidence_sha256) === (action === "collected")) {
    throw Error("Invalid collection state for evidence");
  }
  entry.signature = sign(null, canonical(entry), key).toString("base64url");
  return { entry, checkpoint: { case_id, count: entry.sequence, head_sha256: recordHash(entry) } };
}

export function verifyCustody(entries, registry, checkpoint) {
  if (!checkpoint || !Number.isSafeInteger(checkpoint.count) || checkpoint.count < 1 ||
      !isHash(checkpoint.head_sha256)) throw Error("An independent checkpoint is required");
  const caseId = checkpoint.case_id;
  const keys = trustedKeys(registry, caseId);
  const { previous } = walk(entries, caseId, keys);
  if (entries.length !== checkpoint.count || previous !== checkpoint.head_sha256) {
    throw Error("Custody chain does not match the independent checkpoint");
  }
  return { case_id: caseId, count: entries.length, head_sha256: previous };
}
