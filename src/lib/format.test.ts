import { test } from 'node:test';
import assert from 'node:assert/strict';
import { texteOuDate } from './format.ts';

test('texteOuDate : une date ISO s’affiche en français', () => {
  assert.equal(texteOuDate('2036-12-31'), '31 décembre 2036');
  assert.equal(texteOuDate(' 2041-01-01 '), '1er janvier 2041');
});

test('texteOuDate : un texte libre reste tel quel', () => {
  for (const saisie of ['8 ans', '2036', '2036-13-01', 'avant le 2036-12-31']) assert.equal(texteOuDate(saisie), saisie);
});
