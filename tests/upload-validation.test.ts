import assert from "node:assert/strict";
import { test } from "node:test";
import { validateUpload } from "../supabase/functions/upload-document/validate-upload.ts";

const pdf = Buffer.from("%PDF-1.7\nSYNTHETIC QA ONLY\n");
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const file = (name: string, type: string, bytes: Buffer) => ({
  name, type, size: bytes.length, content: bytes.toString("base64"),
});
const valid = file("test.pdf", "application/pdf", pdf);

test("accepts a recognized header and calculates hash from actual bytes", async () => {
  const checked = await validateUpload(valid);
  assert.equal(checked.ok, true);
  if (checked.ok) {
    assert.deepEqual(Buffer.from(checked.bytes), pdf);
    assert.match(checked.hash, /^[0-9a-f]{64}$/);
    assert.equal((await validateUpload(valid, checked.hash)).ok, true);
  }
  const photo = await validateUpload(file("test.PNG", "", png));
  assert.equal(photo.ok, true);
  if (photo.ok) assert.equal(photo.type, "image/png");
});

test("rejects unsupported, misleading, empty and oversize inputs", async () => {
  const cases = [
    [file("test.txt", "text/plain", pdf), 415],
    [file("fake.pdf", "application/pdf", Buffer.from("harmless QA")), 400],
    [file("test.pdf", "application/pdf", Buffer.alloc(0)), 400],
    [{ ...valid, size: valid.size + 1 }, 400],
    [{ ...valid, size: 21 * 1024 * 1024 }, 413],
    [{ ...valid, name: "../test.pdf" }, 400],
    [{ ...valid, name: "test.constructor", type: "" }, 415],
    [{ ...valid, content: "?" }, 400],
  ] as const;
  for (const [input, expected] of cases) {
    const result = await validateUpload(input);
    assert.equal(result.ok, false);
    if (result.ok === false) assert.equal(result.status, expected);
  }
  const result = await validateUpload(valid, "0".repeat(64));
  assert.equal(result.ok, false);
  if (result.ok === false) assert.equal(result.code, "file_hash_mismatch");
});
