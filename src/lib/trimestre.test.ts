import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleTrimestre, finTrimestre, libelleTrimestre, lireTrimestre, trimestreDe, trimestresProposes } from './trimestre.ts';

test('cleTrimestre : valide l’année et le trimestre', () => {
  assert.equal(cleTrimestre('2026', '3'), '2026-T3');
  assert.equal(cleTrimestre(2026, 1), '2026-T1');
  for (const [a, t] of [['1999', '1'], ['2101', '1'], ['2026', '0'], ['2026', '5'], ['2026', '2.5'], ['abc', '1'], ['2026', ''], [null, 1]]) {
    assert.equal(cleTrimestre(a, t), null, `${a}/${t}`);
  }
});

test('lireTrimestre et libelleTrimestre', () => {
  assert.deepEqual(lireTrimestre('2026-T4'), { annee: 2026, trimestre: 4 });
  assert.equal(lireTrimestre('2026-T5'), null);
  assert.equal(lireTrimestre('2026-3'), null);
  assert.equal(lireTrimestre(null), null);
  assert.equal(libelleTrimestre('2026-T1'), '1er trimestre 2026');
  assert.equal(libelleTrimestre('2026-T3'), '3ᵉ trimestre 2026');
  assert.equal(libelleTrimestre('n’importe quoi'), 'n’importe quoi');
});

test('finTrimestre : dernier jour du trimestre', () => {
  assert.equal(finTrimestre('2026-T1'), '2026-03-31');
  assert.equal(finTrimestre('2026-T2'), '2026-06-30');
  assert.equal(finTrimestre('2026-T3'), '2026-09-30');
  assert.equal(finTrimestre('2026-T4'), '2026-12-31');
  assert.equal(finTrimestre('x'), null);
});

test('trimestreDe et trimestresProposes', () => {
  assert.equal(trimestreDe(new Date('2026-12-06T10:00:00Z')), '2026-T4');
  assert.equal(trimestreDe(new Date('2027-01-01T00:00:00Z')), '2027-T1');
  assert.deepEqual(trimestresProposes(new Date('2026-12-06T00:00:00Z'), 6), ['2026-T4', '2026-T3', '2026-T2', '2026-T1', '2025-T4', '2025-T3']);
  assert.equal(trimestresProposes(new Date('2027-02-01T00:00:00Z')).length, 12);
});
