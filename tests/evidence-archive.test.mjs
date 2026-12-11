import assert from "node:assert/strict";
import test from "node:test";
import { sealEvidenceArchive, openEvidenceArchive } from "../web/evidence-archive.mjs";
import { ingestEvidence } from "../web/ingestion.mjs";

const passphrase = "fixture only strong archive passphrase";
const bytes = 'timestamp,badge,site\r\n2026-12-11T14:00:00Z,BADGE-1,NORTH\r\n';
const makeBatch = () => ingestEvidence([new File([bytes], "access.csv")], {
  actor: "Synthetic investigator", collectedAt: "2026-12-11T16:00:00Z"
});

test("archive round trip retains exact source bytes and acquisition metadata", async () => {
  const batch = await makeBatch();
  const first = await sealEvidenceArchive(batch, passphrase);
  const second = await sealEvidenceArchive(batch, passphrase);
  assert.notDeepEqual(await first.arrayBuffer(), await second.arrayBuffer());
  assert.ok(!(await first.text()).includes("Synthetic investigator"));
  const restored = await openEvidenceArchive(first, passphrase);
  assert.deepEqual(restored.doc, batch.doc);
  assert.equal(await [...restored.originals.values()][0].text(), bytes);
});

test("archive recovery rejects wrong passphrase, tampering, truncation and invalid version", async () => {
  const archive = await sealEvidenceArchive(await makeBatch(), passphrase);
  await assert.rejects(openEvidenceArchive(archive, "some incorrect test passphrase"), /authentication failed/);
  const edited = new Uint8Array(await archive.arrayBuffer());
  edited[edited.length - 1] ^= 1;
  await assert.rejects(openEvidenceArchive(new Blob([edited]), passphrase), /authentication failed/);
  await assert.rejects(openEvidenceArchive(archive.slice(0, 10), passphrase), /size/);
  edited[0] ^= 1;
  await assert.rejects(openEvidenceArchive(new Blob([edited]), passphrase), /version/);
});
