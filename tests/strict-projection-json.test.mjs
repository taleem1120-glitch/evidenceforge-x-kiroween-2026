import assert from "node:assert/strict";
import test from "node:test";
import { parseProjectionJson } from "../web/strict-projection-json.mjs";

test("rejects duplicate members at every object depth", () => {
  for (const text of ['{"sha256":"a","sha256":"b"}', '{"records":[{"event_id":1,"event_id":2}]}', '{"payload":{"Count":1,"Count":2}}']) {
    assert.throws(() => parseProjectionJson(text), /duplicate object members/);
  }
});
test("escaped member names compare by decoded value", () => {
  assert.throws(() => parseProjectionJson(String.raw`{"event_id":1,"event_\u0069d":2}`), /duplicate/);
  assert.throws(() => parseProjectionJson('{"__proto__":1,"__proto__":2}'), /duplicate/);
});
test("identical member names in distinct objects are allowed", () => {
  const value = { records: [{ event_id: 1 }, { event_id: 2 }], nested: { event_id: 3 } };
  assert.deepEqual(parseProjectionJson(JSON.stringify(value)), value);
});
test("quoted structural delimiters do not affect the scan", () => {
  const value = { text: 'a "key": {[,]}, \\ end', arr: ["x", "x", null, 1], nested: { z: true } };
  assert.deepEqual(parseProjectionJson(JSON.stringify(value)), value);
});
test("rejects malformed JSON and excessive nesting", () => {
  assert.throws(() => parseProjectionJson('{"x":1,}'), SyntaxError);
  assert.throws(() => parseProjectionJson("[".repeat(33) + "0" + "]".repeat(33)), /nesting exceeds/);
  assert.doesNotThrow(() => parseProjectionJson("[".repeat(32) + "0" + "]".repeat(32)));
});
test("ordinary JSON values and punctuation remain unchanged", () => {
  for (const value of [null, true, false, 12, "hello", [], {}, { a: 1, b: [2, { a: "3" }], c: { d: false } }]) {
    assert.deepEqual(parseProjectionJson(JSON.stringify(value)), value);
  }
});
