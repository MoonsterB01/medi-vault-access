import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validDob, ageFromDob, dobLabel, ageLabel } from '../supabase/functions/_shared/patient-dob.ts';
const today = '2026-12-30';
test('unknown, non-date, invalid and future values produce no age', () => {
  for (const bad of [null, undefined, '', 0, false, 'null', 'today', 'infinity', '2026-02-29', '2026-04-31', '2026-00-01', '0000-01-01', '2099-01-01', '2026-12-31', '2026-1-1', '2026-12-30T00:00:00Z']) {
    assert.equal(validDob(bad,today), false, String(bad));
    assert.equal(ageFromDob(bad,today), null, String(bad));
  }
});
test('exact age on both sides of birthday and same-day newborn', () => {
  assert.equal(ageFromDob('2000-12-31',today),25);
  assert.equal(ageFromDob('2000-12-30',today),26);
  assert.equal(ageFromDob('2026-12-30',today),0);
  assert.equal(ageFromDob('2000-02-29','2025-02-28'),24);
  assert.equal(ageFromDob('2000-02-29','2025-03-01'),25);
});
test('renderers never turn null into the Unix epoch', () => {
  assert.equal(dobLabel(null),'Not provided');
  assert.equal(ageLabel(null),'Unknown');
  assert.equal(dobLabel('2000-02-29'),'2000-02-29');
});
