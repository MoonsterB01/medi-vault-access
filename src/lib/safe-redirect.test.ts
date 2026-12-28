import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeNextPath } from "./safe-redirect";

const origin = "https://medivault.lovable.app";

test("keeps safe same-site return paths", () => {
  assert.equal(sanitizeNextPath("/patient-dashboard?tab=passport#top", origin), "/patient-dashboard?tab=passport#top");
});

test("rejects external, protocol-relative, backslash, and control-character targets", () => {
  for (const value of ["https://evil.example", "//evil.example", "/\\evil.example", "/\n//evil.example", null]) {
    assert.equal(sanitizeNextPath(value, origin), null);
  }
});