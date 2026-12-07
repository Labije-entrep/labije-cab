import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeDemoValide, demoOuverte, utilisateurDemo } from './demo.ts';

test('le mode démo est fermé sans la variable DEMO_LOGIN', () => {
  assert.equal(demoOuverte({}, 'tnt_demo'), false);
  assert.equal(demoOuverte({ DEMO_LOGIN: '' }, 'tnt_demo'), false);
  assert.equal(demoOuverte({ DEMO_LOGIN: '0' }, 'tnt_demo'), false);
  assert.equal(demoOuverte({ DEMO_LOGIN: 'true' }, 'tnt_demo'), false);
});

test('le mode démo est fermé sur un autre cabinet que celui de démonstration', () => {
  assert.equal(demoOuverte({ DEMO_LOGIN: '1' }, 'tnt_autre'), false);
  assert.equal(demoOuverte({ DEMO_LOGIN: '1' }, null), false);
  assert.equal(demoOuverte({ DEMO_LOGIN: '1' }, undefined), false);
});

test('le mode démo ouvre le cabinet et le client, rien d’autre', () => {
  const env = { DEMO_LOGIN: '1' };
  assert.equal(demoOuverte(env, 'tnt_demo'), true);
  assert.equal(utilisateurDemo(env, 'tnt_demo', 'cabinet'), 'usr_gestionnaire');
  assert.equal(utilisateurDemo(env, 'tnt_demo', 'client'), 'usr_claire');
  assert.equal(utilisateurDemo(env, 'tnt_demo', 'editeur'), null);
  assert.equal(utilisateurDemo(env, 'tnt_demo', 'usr_editeur'), null);
  assert.equal(utilisateurDemo({}, 'tnt_demo', 'cabinet'), null);
  assert.equal(utilisateurDemo(env, 'tnt_autre', 'cabinet'), null);
});

test('code d’accès : libre sans DEMO_CODE, exigé sinon', () => {
  assert.equal(codeDemoValide({}, undefined), true);
  assert.equal(codeDemoValide({ DEMO_CODE: '' }, 'x'), true);
  const env = { DEMO_CODE: 'abcd-efgh' };
  assert.equal(codeDemoValide(env, 'abcd-efgh'), true);
  assert.equal(codeDemoValide(env, ' ABCD-EFGH '), true);
  assert.equal(codeDemoValide(env, 'abcd-efg'), false);
  assert.equal(codeDemoValide(env, ''), false);
  assert.equal(codeDemoValide(env, null), false);
});
