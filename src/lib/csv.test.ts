import assert from "node:assert/strict";
import test from "node:test";
import { escapeCsvCell } from "./csv";

test("neutralizes spreadsheet formulas and safely quotes text", () => {
  assert.equal(escapeCsvCell("=HYPERLINK(\"https://bad.example\")"), '"\'=HYPERLINK(""https://bad.example"")"');
  assert.equal(escapeCsvCell("Patient, \"A\""), '"Patient, ""A"""');
});

test("keeps numeric billing values numeric-looking", () => {
  assert.equal(escapeCsvCell(-125.5), '"-125.5"');
});