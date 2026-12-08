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
import { conseillerDe, preparerRapport, empreinteRapport, pdfDe, suiviTrimestre, journalRemises } from '../src/lib/rapport';
import { ecrivable } from '../src/lib/rapport-pdf';
import { tenantParHote, utilisateurParId } from '../src/lib/db';
import { traiter } from '../src/lib/gestion';
import { points as enPoints } from '../src/lib/format';
import { readFileSync } from 'node:fs';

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

test('le conseiller montré au client a un téléphone et un e-mail : ceux de la page Contact à défaut de réglage', async () => {
  const { db, a } = await monde();
  db.exec("DELETE FROM page_contenu WHERE tenant_id = ? AND cle = 'contact'", a.id);
  db.exec(
    "INSERT INTO page_contenu (id, tenant_id, cle, langue, titre, contenu_json, maj_le) VALUES ('pc-contact', ?, 'contact', 'fr', 'Contact', ?, '2026-01-01')",
    a.id, JSON.stringify({ coordonnees: { telephone: ' 01 02 03 04 05 ', email: 'bonjour@cabinet.test' } }),
  );
  assert.deepEqual(await conseillerDe(db, a.id), { nom: null, telephone: '01 02 03 04 05', email: 'bonjour@cabinet.test' });
  db.exec("INSERT INTO reglage (tenant_id, cle, valeur) VALUES (?, 'conseiller_email', 'moi@cabinet.test')", a.id);
  assert.equal((await conseillerDe(db, a.id)).email, 'moi@cabinet.test');
});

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

const formulaire = (o: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

test('la répartition du rapport est celle de l’arrêté du trimestre, jamais une postérieure', async () => {
  const { db, a, b, tenant, viewer } = await monde();
  const d = a.donnees;
  const poser = (pf: string, date: string, montant: number) =>
    db.exec('INSERT INTO repartition_arretee (portefeuille_id, date, classe, montant_cents) VALUES (?, ?, ?, ?)', pf, date, 'liquidites', montant);
  const preparer = async () => (await preparerRapport(db, tenant, viewer, T, ''))!;

  // Seule une répartition postérieure existe : la section est omise et le gestionnaire sait quoi saisir.
  poser(d.portefeuille, '2026-07-31', 99_000_00);
  let p = await preparer();
  assert.deepEqual(p.donnees.portefeuilles, []);
  assert.deepEqual(p.repartitionsManquantes.map((m) => [m.portefeuilleId, m.date]), [[d.portefeuille, '2026-06-30']]);

  poser(d.portefeuille, '2026-06-30', 105_000_00);
  poser(b.donnees.portefeuille, '2026-06-30', 1);
  p = await preparer();
  assert.deepEqual(p.donnees.portefeuilles.map((x) => [x.arreteLe, x.classes.map((c) => c.montantCents)]), [['2026-06-30', [105_000_00]]]);
  assert.deepEqual(p.repartitionsManquantes, []);
  // Un autre cabinet ne lit rien de ces instantanés, même avec le bon identifiant de client.
  const autre = (await tenantParHote(db, b.hote))!;
  assert.deepEqual((await preparerRapport(db, autre, viewer, T, ''))!.donnees.portefeuilles, []);

  // Un rendez-vous déjà passé au jour d'établissement n'est pas annoncé comme prévu.
  db.exec("INSERT INTO fiche (utilisateur_id, prochain_point) VALUES (?, '2026-07-15') ON CONFLICT(utilisateur_id) DO UPDATE SET prochain_point = excluded.prochain_point", viewer.id);
  assert.equal((await preparerRapport(db, tenant, viewer, T, '', '2026-07-10'))!.donnees.prochainPoint, '2026-07-15');
  assert.equal((await preparerRapport(db, tenant, viewer, T, '', '2026-12-08'))!.donnees.prochainPoint, null);
  assert.equal(enPoints(-902), '−9,02\u202fpts');
  assert.equal(enPoints(24), '+0,24\u202fpts');
});

test('un arrêté conserve la répartition ; saisi pour une date passée, il ne fait pas reculer les valeurs actuelles', async () => {
  const { db, a } = await monde();
  const d = a.donnees;
  const arreter = async (date: string, valo: string) => {
    const saisie = { pf: d.portefeuille, date, e0_id: d.enveloppe, l0_id: d.ligne, l0_valo: valo, e0_perf: '', valeur: valo, valeur_init: '', verse: '' };
    const vu = await traiter(db, a.id, d.viewer, 'arrete', formulaire(saisie));
    assert.ok(vu.apercu, JSON.stringify(vu.erreurs));
    const ok = await traiter(db, a.id, d.viewer, 'arrete', formulaire({ ...saisie, confirmer: '1', vu: vu.apercu!.empreinte! }));
    assert.equal(ok.apercu, undefined, JSON.stringify(ok.erreurs));
    return vu.apercu!;
  };
  const instantane = (date: string) =>
    db.un<{ m: number | null }>('SELECT SUM(montant_cents) AS m FROM repartition_arretee WHERE portefeuille_id = ? AND date = ?', d.portefeuille, date)!.m;
  const ligne = () => db.un<{ v: number; le: string }>('SELECT valorisation_cents AS v, arrete_le AS le FROM ligne WHERE id = ?', d.ligne)!;

  assert.equal((await arreter('2026-07-31', '70000,00')).posterieur, null);
  assert.equal(instantane('2026-07-31'), 70_000_00);

  assert.equal((await arreter('2026-06-30', '60000,00')).posterieur, '2026-07-31');
  assert.equal(instantane('2026-06-30'), 60_000_00);
  assert.equal(instantane('2026-07-31'), 70_000_00);
  assert.deepEqual({ ...ligne() }, { v: 70_000_00, le: '2026-07-31' });

  // Retirer le point d'une date retire la répartition conservée ce jour-là, et elle seule.
  const point = db.un<{ id: string }>("SELECT id FROM point WHERE portefeuille_id = ? AND date = '2026-06-30'", d.portefeuille)!;
  await traiter(db, a.id, d.viewer, 'suppr_point', formulaire({ pf: d.portefeuille, id: point.id }));
  assert.equal(instantane('2026-06-30'), null);
  assert.equal(instantane('2026-07-31'), 70_000_00);
});

test('à la migration, la répartition actuelle devient le premier instantané, à sa date', () => {
  const db = baseNeuve('0024');
  const { A: a } = troisCabinets(db);
  db.brut.exec(readFileSync(new URL('../migrations/0025_repartition_arretee.sql', import.meta.url), 'utf8'));
  assert.deepEqual(
    db.tous('SELECT date, classe, montant_cents FROM repartition_arretee WHERE portefeuille_id = ?', a.donnees.portefeuille).map((r) => ({ ...r })),
    [{ date: '2026-05-31', classe: 'liquidites', montant_cents: 5_000_000 }],
  );
});

