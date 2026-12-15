// Reject ambiguous object members before a forensic projection is trusted.
// The caller bounds UTF-8 input size. JSON.parse validates the grammar; the
// token pass checks decoded member names and limits nesting independently.
export function parseProjectionJson(text) {
  const value = JSON.parse(text);
  const stack = [];
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\],]/g;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    const frame = stack.at(-1);
    if (token === "{" || token === "[") {
      if (stack.length >= 32) throw Error("EVTX projection JSON nesting exceeds limit");
      stack.push(token === "{" ? { keys: new Set(), expectKey: true } : null);
    } else if (token === "}" || token === "]") {
      stack.pop();
    } else if (token === ",") {
      if (frame) frame.expectKey = true;
    } else if (frame?.expectKey) {
      const key = JSON.parse(token);
      if (frame.keys.has(key)) throw Error("EVTX projection JSON contains duplicate object members");
      frame.keys.add(key);
      frame.expectKey = false;
    }
  }
  return value;
}
