import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { verifyCustody } from "./signed-ledger.mjs";

async function readJson(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error("Invalid verification input size");
    const bytes = Buffer.alloc(info.size + 1);
    let read = 0;
    while (read < bytes.length) {
      const { bytesRead } = await file.read(bytes, read, bytes.length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    if (read !== info.size) throw Error("Verification input changed during read");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, read)));
  } finally {
    await file.close();
  }
}

try {
  const args = process.argv.slice(2);
  if (args.length !== 3) throw Error("Usage: node custody/verify-ledger.mjs LEDGER TRUST_REGISTRY CHECKPOINT");
  console.log(JSON.stringify(verifyCustody(...await Promise.all(args.map(readJson))), null, 2));
} catch (error) {
  console.error(`Custody verification rejected: ${error.message}`);
  process.exitCode = 1;
}
