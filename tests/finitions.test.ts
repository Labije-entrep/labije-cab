// 16. Finitions de la recette du gérant : ce que le client lit quand son rapport tarde, une performance qui ne se dit « du mois » que
// quand elle l'est, la classe « Capital-investissement » et la page d'un document introuvable à la charte du cabinet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseNeuve } from './support/d1.ts';
import { pageDocumentIntrouvable } from '../src/lib/fichiers';
import { plusDunMois } from '../src/lib/gestion';
import { THEMES } from '../src/lib/themes';
import { attenteRapport } from '../src/lib/trimestre';

test('rapport attendu : « en préparation » pour un trimestre clos déjà suivi et non publié, sinon le prochain', () => {
  const jour = new Date('2026-12-08T10:00:00Z');
  assert.deepEqual(attenteRapport(jour, '2026-01-31', []), { enPreparation: '2026-T3', apres: '2026-12-31' });
  assert.equal(attenteRapport(jour, '2026-01-31', ['2026-T3']).enPreparation, null);
  assert.equal(attenteRapport(jour, '2026-10-31', []).enPreparation, null, 'client arrivé après la fin du trimestre');
  assert.equal(attenteRapport(jour, null, []).enPreparation, null);
});

test('performance : plus d’un mois civil entre deux points se signale', () => {
  assert.equal(plusDunMois('2026-09-30', '2026-10-31'), false);
  assert.equal(plusDunMois('2025-12-31', '2026-01-31'), false);
  assert.equal(plusDunMois('2026-07-31', '2026-10-31'), true);
});

test('la migration 0027 ne renomme que le libellé resté d’origine', () => {
  const db = baseNeuve();
  db.exec("INSERT INTO tenant (id, nom, cree_le) VALUES ('t1', 'Un', '2026-01-01'), ('t2', 'Deux', '2026-01-01')");
  db.exec("INSERT INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif) VALUES ('t1', 'classe_actif', 'private_equity', 'Private equity', 1, 1), ('t2', 'classe_actif', 'private_equity', 'Non coté', 1, 1)");
  db.exec(readFileSync('migrations/0027_capital_investissement.sql', 'utf8'));
  assert.deepEqual(db.tous<{ libelle: string }>("SELECT libelle FROM liste_valeur WHERE cle = 'private_equity' ORDER BY tenant_id").map((r) => r.libelle), ['Capital-investissement', 'Non coté']);
});

test('document introuvable : logo, nom et couleurs du cabinet, échappés ; couleurs identiques à app.css', async () => {
  const html = await pageDocumentIntrouvable('/espace/rapports', null, { cabinet: 'A & <B>', logo: '/logo-cabinet?v=1', theme: 'maison' }).text();
  assert.ok(html.includes('/logo-cabinet?v=1') && html.includes('A &amp; &lt;B&gt;') && html.includes('background:#070a10'), html);
  const css = readFileSync('src/styles/app.css', 'utf8');
  for (const t of THEMES) {
    const bloc = css.slice(css.indexOf(`:root[data-cabinet-theme="${t.id}"]`));
    assert.equal(/--accent:\s*(#[0-9a-f]{6})/i.exec(bloc)![1].toLowerCase(), t.accent, t.id);
  }
});
