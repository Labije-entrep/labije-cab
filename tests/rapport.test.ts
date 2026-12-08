// 14. Rapport trimestriel et espace client (recette du gérant, lot 5) : chiffres tirés des arrêtés, PDF fabriqué, relu puis publié,
// jamais visible avant, figé après ; journal des remises ; cloisonnement entre clients et entre cabinets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { baseNeuve } from './support/d1.ts';
import { ouvrirSession, poserFichiers, troisCabinets } from './support/monde.ts';
import { dernier, envoyer, environnement, reseau } from './support/serveur.ts';
import { performances } from '../src/lib/espace';
import { courbe } from '../src/lib/espace';
import { preparerRapport, empreinteRapport, pdfDe, suiviTrimestre, journalRemises } from '../src/lib/rapport';
import { ecrivable } from '../src/lib/rapport-pdf';
import { tenantParHote, utilisateurParId } from '../src/lib/db';

const pt = (date: string, valeur: number, verse: number) => ({ id: date, portefeuille_id: 'p', date, valeur_cents: valeur, versements_cumules_cents: verse });

test('performance du trimestre, de l’année et depuis l’origine : même enchaînement, bases différentes', () => {
  const points = [pt('2025-09-30', 1000_00, 1000_00), pt('2025-12-31', 1100_00, 1000_00), pt('2026-06-30', 1210_00, 1000_00), pt('2026-09-30', 1431_00, 1100_00)];
  const p = performances(points, '2026-07-01', '2026-09-30');
  assert.equal(p.trimestre.bp, 1000); // (1431 − 1210 − 100) / 1210
  assert.equal(p.trimestre.du, '2026-06-30');
  assert.equal(p.trimestre.versementsCents, 100_00);
  assert.equal(p.annee.du, '2025-12-31');
  assert.equal(p.annee.bp, 2100);
  assert.equal(p.origine.du, '2025-09-30');
  assert.equal(p.origine.bp, 3310);
  assert.equal(performances([points[0]], '2025-07-01', '2025-09-30').trimestre.bp, null);
});

test('la courbe tient à la largeur demandée et n’écrase pas les valeurs', () => {
  const points = [pt('2025-09-30', 1_000_000_00, 900_000_00), pt('2026-09-30', 1_200_000_00, 950_000_00)];
  const large = courbe(points)!;
  const etroite = courbe(points, 'etroite')!;
  assert.ok(etroite.largeur < 375 && large.largeur > etroite.largeur);
  assert.equal(large.tronquee, true);
  assert.ok(etroite.reperes.length <= 3);
});

async function monde() {
  reseau.vider();
  const db = baseNeuve();
  const { A: a, B: b } = troisCabinets(db);
  const env = environnement(db);
  await poserFichiers(env.FICHIERS, a);
  // Deux arrêtés qui encadrent le 2ᵉ trimestre 2026.
  db.exec('DELETE FROM point WHERE portefeuille_id IN (?, ?)', a.donnees.portefeuille, a.donnees.portefeuille2);
  db.exec('INSERT INTO point (id, portefeuille_id, date, valeur_cents, versements_cumules_cents) VALUES (?, ?, ?, ?, ?)', 'r1', a.donnees.portefeuille, '2026-03-31', 100_000_00, 100_000_00);
  db.exec('INSERT INTO point (id, portefeuille_id, date, valeur_cents, versements_cumules_cents) VALUES (?, ?, ?, ?, ?)', 'r2', a.donnees.portefeuille, '2026-06-30', 105_000_00, 100_000_00);
  const tenant = (await tenantParHote(db, a.hote))!;
  const viewer = (await utilisateurParId(db, a.donnees.viewer))!;
  const base = `/gestionnaire/viewers/${a.donnees.viewer}`;
  const associe = ouvrirSession(db, a.associe);
  return { db, a, b, env, tenant, viewer, base, associe };
}
const T = '2026-T2';

test('sans arrêté dans le trimestre le rapport est bloqué ; les honoraires s’affichent sans être déduits', async () => {
  const { db, tenant, viewer } = await monde();
  assert.ok((await preparerRapport(db, tenant, viewer, '2025-T1', ''))!.bloquant);
  const avant = (await preparerRapport(db, tenant, viewer, T, ''))!;
  assert.equal(avant.bloquant, null);
  assert.equal(avant.donnees.valeurCents, 105_000_00);
  assert.equal(avant.donnees.perf.trimestre.bp, 500);
  db.exec("INSERT INTO honoraire (id, viewer_id, date, montant_cents, cree_le) VALUES ('h1', ?, '2026-05-02', 45000, '2026-05-02')", viewer.id);
  const apres = (await preparerRapport(db, tenant, viewer, T, ''))!;
  assert.equal(apres.donnees.perf.trimestre.bp, 500);
  assert.equal(apres.donnees.honoraires[0].montantCents, 45000);
  assert.notEqual(await empreinteRapport(avant.donnees), await empreinteRapport(apres.donnees));
});

test('le PDF écrit le français et l’euro, tient sur plusieurs pages et ne casse sur aucun caractère', async () => {
  const { db, tenant, viewer } = await monde();
  assert.equal(ecrivable('−1\u202f000 € · 3ᵉ œuvre Łódź 😀'), '-1\u00a0000 € · 3e œuvre Lódz ?');
  for (let i = 0; i < 60; i++) {
    db.exec('INSERT INTO mouvement (id, viewer_id, date, libelle, montant_cents, statut, en_cours) VALUES (?, ?, ?, ?, ?, ?, 0)', `m${i}`, viewer.id, '2026-05-10', `Arbitrage « équilibré » n° ${i} `.repeat(3), 1000, 'execute');
  }
  const prep = (await preparerRapport(db, tenant, viewer, T, `Trimestre à l’équilibre.\n\n${'Mot très long '.repeat(200)}${'x'.repeat(300)}`))!;
  const pdf = await pdfDe(prep.donnees, tenant, null);
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), '%PDF-');
  assert.ok((await PDFDocument.load(pdf)).getPageCount() >= 3);
});

test('brouillon invisible du client, publication de ce qui a été relu, PDF figé, journal et e-mail', async () => {
  const { db, a, b, env, tenant, viewer, base, associe } = await monde();
  const client = ouvrirSession(db, a.viewerCompte);
  const poster = (formulaire: Record<string, string>) => envoyer(env, { url: `${base}/rapport`, hote: a.hote, cookie: associe, formulaire });
  const documents = () => db.compte('document', 'viewer_id = ? AND trimestre = ?', viewer.id, T);

  await poster({ action: 'brouillon', periode: T, commentaire: 'Un trimestre calme.' });
  assert.equal(documents(), 0);

  // La relecture : le cabinet seulement.
  const relire = `${base}/rapport.pdf?periode=${T}`;
  const lu = await envoyer(env, { url: relire, hote: a.hote, cookie: associe });
  assert.equal(lu.statut, 200);
  assert.equal(lu.entetes.get('content-type'), 'application/pdf');
  assert.equal((await envoyer(env, { url: relire, hote: b.hote, cookie: ouvrirSession(db, b.associe) })).statut, 404);
  assert.notEqual((await envoyer(env, { url: relire, hote: a.hote, cookie: client })).statut, 200);

  // Une empreinte périmée ne publie rien.
  assert.match((await poster({ action: 'publier', periode: T, vu: 'perimee', prevenir: '1' })).location!, /ok=modifie/);
  assert.equal(documents(), 0);

  await envoyer(env, { url: `${base}/rapport?periode=${T}`, hote: a.hote, cookie: associe });
  const vu = dernier.rendu!.empreinte as string;
  const publie = await poster({ action: 'publier', periode: T, vu, prevenir: '1' });
  assert.match(publie.location!, /ok=publie&courriel=envoye/);
  assert.equal(documents(), 1);
  const courriel = reseau.courriels().at(-1)!;
  assert.equal(courriel.a, viewer.email);
  assert.match(courriel.sujet, /2ᵉ trimestre 2026/);
  assert.match(courriel.texte, /\/connexion/);

  const doc = db.un<{ id: string }>('SELECT id FROM document WHERE viewer_id = ? AND trimestre = ?', viewer.id, T)!;
  const fichier = `/fichiers/document/${doc.id}`;
  const octets = () => Buffer.from(db.un<{ pdf: Uint8Array }>('SELECT pdf FROM document_contenu WHERE document_id = ?', doc.id)!.pdf).toString('base64');
  const fige = octets();
  // Un arrêté saisi après coup ne change pas le rapport publié.
  db.exec("UPDATE point SET valeur_cents = 999 WHERE id = 'r2'");
  assert.equal(octets(), fige);

  // Le client le télécharge, même sans stockage de fichiers ; un autre client, un autre cabinet, personne d'autre.
  const sansStockage = { ...env, FICHIERS: undefined as never };
  const recu = await envoyer(sansStockage, { url: fichier, hote: a.hote, cookie: client });
  assert.equal(recu.statut, 200);
  assert.equal(recu.entetes.get('content-type'), 'application/pdf');
  assert.equal((await envoyer(env, { url: fichier, hote: a.hote, cookie: ouvrirSession(db, a.viewer2Compte) })).statut, 404);
  assert.equal((await envoyer(env, { url: fichier, hote: b.hote, cookie: ouvrirSession(db, b.viewerCompte) })).statut, 404);
  assert.equal((await envoyer(sansStockage, { url: `/fichiers/document/${a.donnees.document}`, hote: a.hote, cookie: client })).statut, 503);

  const [ligne] = (await suiviTrimestre(db, a.id, T)).filter((l) => l.id === viewer.id);
  assert.ok(ligne.remise?.prevenu_le && ligne.luLe);
  assert.equal((await suiviTrimestre(db, b.id, T)).some((l) => l.id === viewer.id), false);

  // Republier remplace : un seul fichier par trimestre, deux lignes au journal.
  db.exec("UPDATE point SET valeur_cents = 10500000 WHERE id = 'r2'");
  await envoyer(env, { url: `${base}/rapport?periode=${T}`, hote: a.hote, cookie: associe });
  await poster({ action: 'publier', periode: T, vu: dernier.rendu!.empreinte as string });
  assert.equal(documents(), 1);
  assert.equal(db.compte('document_contenu'), 1);
  assert.equal((await journalRemises(db, a.id)).filter((r) => r.trimestre === T).length, 2);
  assert.equal((await journalRemises(db, b.id)).length, 0);

  // Le retirer fonctionne aussi sans stockage, et emporte le contenu.
  const nouveau = db.un<{ id: string }>('SELECT id FROM document WHERE viewer_id = ? AND trimestre = ?', viewer.id, T)!;
  await envoyer(sansStockage, { url: `/gestionnaire/fichiers/supprimer/${nouveau.id}`, hote: a.hote, cookie: associe, formulaire: {} });
  assert.equal(documents(), 0);
  assert.equal(db.compte('document_contenu'), 0);
  assert.equal(tenant.id, a.id);
});

test('un PDF déposé entre au journal et peut prévenir le client ; un accès suspendu n’est pas prévenu', async () => {
  const { db, a, env, viewer, associe } = await monde();
  const deposer = (prevenir: boolean) => {
    const f = new FormData();
    f.set('periode', T);
    f.set('fichier', new File([new TextEncoder().encode('%PDF-1.4 test')], 'r.pdf', { type: 'application/pdf' }));
    if (prevenir) f.set('prevenir', '1');
    return envoyer(env, { url: `/gestionnaire/fichiers/rapport-trimestriel?viewer_id=${viewer.id}`, hote: a.hote, cookie: associe, multipart: f });
  };
  assert.match((await deposer(true)).location!, /courriel=envoye/);
  assert.equal(db.compte('rapport_remis', "origine = 'depot' AND prevenu_le IS NOT NULL"), 1);
  db.exec('UPDATE utilisateur SET actif = 0 WHERE id = ?', viewer.id);
  const avant = reseau.courriels().length;
  assert.match((await deposer(true)).location!, /courriel=echec/);
  assert.equal(reseau.courriels().length, avant);
});

test('l’accueil et les pages du client se construisent, avec ou sans données', async () => {
  const { db, a, env } = await monde();
  for (const [compte, chemin] of [[a.viewerCompte, '/espace'], [a.viewer2Compte, '/espace'], [a.viewerCompte, '/espace/rapports'], [a.viewer2Compte, '/espace/strategie']] as const) {
    const r = await envoyer(env, { url: chemin, hote: a.hote, cookie: ouvrirSession(db, compte) });
    assert.equal(r.statut, 200, chemin);
  }
});
