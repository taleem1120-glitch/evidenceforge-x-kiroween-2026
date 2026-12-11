import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { appendCustody, verifyCustody } from "../custody/signed-ledger.mjs";

const case_id = "CASE-SYNTH";
const timestamp_utc = "2026-12-11T14:00:00.000Z";
const evidence_sha256 = "a".repeat(64);
const collector = generateKeyPairSync("ed25519");
const examiner = generateKeyPairSync("ed25519");
const registration = (pair, operator_id, role) => ({
  case_id, operator_id, role, public_key_pem: pair.publicKey.export({ type: "spki", format: "pem" })
});
const registry = [registration(collector, "A", "collector"), registration(examiner, "B", "examiner")];
const append = (entries, action, key, trusted = registry, hash = evidence_sha256) =>
  appendCustody(entries, { case_id, action, evidence_sha256: hash, timestamp_utc }, key.privateKey, trusted);
const first = append([], "collected", collector);
const second = append([first.entry], "examined", examiner);
const ledger = [first.entry, second.entry];

test("independent verifier accepts two provisioned operators and the pinned head", () => {
  assert.deepEqual(verifyCustody(ledger, registry, second.checkpoint), second.checkpoint);
  assert.equal(ledger[0].operator_id, "A");
  assert.equal(ledger[1].operator_id, "B");
});

test("rejects unauthorized role, untrusted key, cross-case registration and orphan evidence", () => {
  assert.throws(() => append(ledger, "released", examiner), /unauthorized/);
  assert.throws(() => append(ledger, "examined", generateKeyPairSync("ed25519")), /unauthorized/);
  assert.throws(() => append(ledger, "examined", examiner,
    [registry[0], { ...registry[1], case_id: "OTHER" }]), /unauthorized/);
  assert.throws(() => append(ledger, "examined", examiner, registry, "b".repeat(64)), /collection state/);
  assert.throws(() => append(ledger, "collected", collector), /collection state/);
});

test("rejects fabricated, modified, reordered, truncated and replayed records", () => {
  const verify = records => verifyCustody(records, registry, second.checkpoint);
  assert.throws(() => verify([{ ...first.entry, evidence_sha256: "b".repeat(64) }, second.entry]), /signature/);
  assert.throws(() => verify([first.entry, { ...second.entry, signature: first.entry.signature }]), /signature/);
  assert.throws(() => verify([first.entry, { ...second.entry, operator_id: "A" }]), /unauthorized/);
  assert.throws(() => verify([second.entry, first.entry]), /chain link/);
  assert.throws(() => verify([first.entry]), /checkpoint/);
  assert.throws(() => verify([first.entry, first.entry]), /chain link/);
  assert.throws(() => verifyCustody(ledger, registry, null), /checkpoint/);
});
