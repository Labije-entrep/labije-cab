// 13. Fiche client et « Mon site » (recette du gérant, lot 4) : données de suivi, honoraires, statut unique d'un mouvement, type
// d'enveloppe, publication d'une page par section avec brouillon, PDF de la bibliothèque, modèle d'import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseNeuve, empreinte } from './support/d1.ts';
import { ouvrirSession, troisCabinets } from './support/monde.ts';
import { envoyer, environnement, reseau } from './support/serveur.ts';
import { analyserImport, traiter } from '../src/lib/gestion';
import { aSurveiller, plusJours } from '../src/lib/journee';
import { brouillonDe, chargerPage, modeleParCle, traiterSection } from '../src/lib/site';
import { GET as modeleImport } from '../src/pages/gestionnaire/modele-import.csv.ts';
import { aujourdhuiParis } from '../src/lib/dates';

const JOUR = aujourdhuiParis();

const formulaire = (o: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

function monde() {
  reseau.vider();
  const db = baseNeuve();
  const { A: a, B: b } = troisCabinets(db);
  const env = environnement(db);
  return { db, a, b, env };
}

test('les dates de suivi s’enregistrent ; un fait ne peut pas être dans le futur, une échéance oui', async () => {
  const { db, a } = monde();
  const v = a.donnees.viewer;
  const refus = await traiter(db, a.id, v, 'fiche', formulaire({ der_le: plusJours(JOUR, 1) }));
  assert.ok(refus.erreurs.der_le);
  const ok = await traiter(db, a.id, v, 'fiche', formulaire({
    der_le: plusJours(JOUR, -400), revue_le: plusJours(JOUR, 10), identite_expire_le: plusJours(JOUR, -3), vigilance_le: plusJours(JOUR, 200),
    dettes: '120 000,00', liquidites_dispo: '15000', objectifs: 'Transmettre',
  }));
  assert.deepEqual(ok.erreurs, {});
  assert.deepEqual({ ...db.un('SELECT der_le, dettes_cents, liquidites_dispo_cents, objectifs FROM fiche WHERE utilisateur_id = ?', v) }, {
    der_le: plusJours(JOUR, -400), dettes_cents: 12_000_000, liquidites_dispo_cents: 1_500_000, objectifs: 'Transmettre',
  });
  // « À surveiller » : les échéances dépassées ou à moins de 30 jours, pas les lointaines.
  const details = (await aSurveiller(db, a.id, [], JOUR)).map((x) => x.detail);
  assert.equal(details.filter((d) => d.startsWith('revue du profil à faire')).length, 1);
  assert.equal(details.filter((d) => d.startsWith('pièce d’identité expirée')).length, 1);
  assert.equal(details.filter((d) => d.startsWith('vigilance')).length, 0);
});

test('un honoraire prélevé se note sans toucher aux valeurs, et jamais chez un autre cabinet', async () => {
  const { db, a, b } = monde();
  const v = a.donnees.viewer;
  const valeurs = () => JSON.stringify([db.un('SELECT SUM(valeur_cents) AS s, COUNT(*) AS n FROM point'), db.un('SELECT SUM(valorisation_cents) AS s FROM enveloppe')]);
  const avant = valeurs();
  assert.deepEqual((await traiter(db, a.id, v, 'honoraire', formulaire({ date: JOUR, montant: '450,00', libelle: 'T3' }))).erreurs, {});
  assert.equal(valeurs(), avant);
  const h = db.un<{ id: string; montant_cents: number }>('SELECT id, montant_cents FROM honoraire WHERE viewer_id = ?', v)!;
  assert.equal(h.montant_cents, 45_000);
  assert.ok((await traiter(db, a.id, v, 'honoraire', formulaire({ date: plusJours(JOUR, 2), montant: '1' }))).erreurs.date);

  const etat = empreinte(db);
  // B vise le client de A, puis vise l'honoraire de A à travers son propre client.
  assert.ok((await traiter(db, b.id, v, 'suppr_honoraire', formulaire({ id: h.id }))).erreurs.general);
  await traiter(db, b.id, b.donnees.viewer, 'suppr_honoraire', formulaire({ id: h.id }));
  assert.equal(empreinte(db), etat);
  await traiter(db, a.id, v, 'suppr_honoraire', formulaire({ id: h.id }));
  assert.equal(db.compte('honoraire'), 0);
});

test('un mouvement n’a qu’un statut : l’avancement et « en cours » s’en déduisent', async () => {
  const { db, a, b } = monde();
  const v = a.donnees.viewer;
  const lire = () => db.un<{ statut: string; etape: number; en_cours: number; id: string }>("SELECT id, statut, etape, en_cours FROM mouvement WHERE libelle = 'Essai'")!;
  await traiter(db, a.id, v, 'mouvement', formulaire({ date: JOUR, libelle: 'Essai', statut: 'transmis', etape: '3' }));
  assert.deepEqual([lire().etape, lire().en_cours], [2, 1]);
  await traiter(db, a.id, v, 'mouvement_statut', formulaire({ id: lire().id, statut: 'execute' }));
  assert.deepEqual([lire().statut, lire().etape, lire().en_cours], ['execute', 0, 0]);
  const etat = empreinte(db);
  assert.ok((await traiter(db, b.id, b.donnees.viewer, 'mouvement_statut', formulaire({ id: lire().id, statut: 'transmis' }))).erreurs.general);
  assert.equal(empreinte(db), etat);
});

test('le type d’une enveloppe vient de la liste du cabinet', async () => {
  const { db, a } = monde();
  const d = a.donnees;
  const e = db.un<{ id: string; libelle: string }>('SELECT id, libelle FROM enveloppe WHERE portefeuille_id = ? ORDER BY rang, id', d.portefeuille)!;
  const saisie = (type: string) => formulaire({ pf: d.portefeuille, n: '1', r0_id: e.id, r0_libelle: e.libelle, r0_valo: '100', r0_arrete: JOUR, r0_type: type });
  assert.ok((await traiter(db, a.id, d.viewer, 'enveloppes', saisie('inconnu'))).erreurs.r0_type);
  assert.deepEqual((await traiter(db, a.id, d.viewer, 'enveloppes', saisie('pea'))).erreurs, {});
  assert.equal(db.un<{ type: string }>('SELECT type FROM enveloppe WHERE id = ?', e.id)!.type, 'pea');
});

test('une page se publie section par section ; l’aperçu ne change pas le site', async () => {
  const { db, a, b } = monde();
  const m = modeleParCle('accueil')!;
  const live = async () => (await chargerPage(db, a.id, 'accueil')).c;
  await traiterSection(db, a.id, m, formulaire({ section: 'entete', action: 'publier', titre: 'En ligne', intro: 'Intro' }));
  await traiterSection(db, a.id, m, formulaire({ section: 'citation', action: 'apercu', 'citation.texte': 'À relire' }));
  assert.equal((await live())?.citation?.texte ?? '', '');
  assert.equal((await brouillonDe(db, a.id, 'accueil'))?.contenu.citation.texte, 'À relire');
  // Publier une autre section ne met pas le brouillon en ligne et ne le perd pas.
  await traiterSection(db, a.id, m, formulaire({ section: 'entete', action: 'publier', titre: 'Nouveau titre' }));
  assert.equal((await live())?.titre, 'Nouveau titre');
  assert.equal((await live())?.citation?.texte ?? '', '');
  assert.equal((await brouillonDe(db, a.id, 'accueil'))?.contenu.citation.texte, 'À relire');
  await traiterSection(db, a.id, m, formulaire({ section: 'citation', action: 'publier', 'citation.texte': 'À relire' }));
  assert.equal((await live())?.citation.texte, 'À relire');
  assert.equal(await brouillonDe(db, a.id, 'accueil'), null);
  assert.equal(await brouillonDe(db, b.id, 'accueil'), null);
});

test('le PDF de la bibliothèque : le personnel du cabinet seul', async () => {
  const { db, a, b, env } = monde();
  const cle = `${a.id}/documents/interne.pdf`;
  await env.FICHIERS.put(cle, new TextEncoder().encode('%PDF-1.4').buffer as ArrayBuffer, { httpMetadata: { contentType: 'application/pdf' } });
  db.exec('UPDATE document_interne SET cle_fichier = ? WHERE id = ?', cle, a.donnees.documentInterne);
  const url = `/fichiers/bibliotheque/${a.donnees.documentInterne}`;
  assert.equal((await envoyer(env, { url, hote: a.hote, cookie: ouvrirSession(db, a.associe) })).statut, 200);
  assert.equal((await envoyer(env, { url, hote: a.hote, cookie: ouvrirSession(db, a.viewerCompte) })).statut, 404);
  assert.equal((await envoyer(env, { url, hote: b.hote, cookie: ouvrirSession(db, b.associe) })).statut, 404);
  assert.equal((await envoyer(env, { url, hote: a.hote })).statut, 404);
});

test('le fichier modèle de l’import est lu par l’import', async () => {
  const { db, a } = monde();
  const texte = await (await (modeleImport as unknown as () => Promise<Response> | Response)()).text();
  const r = await analyserImport(db, a.id, texte);
  const lignes = (r as { lignes: { motif: string }[] }).lignes;
  assert.equal(lignes.length, 2, JSON.stringify(r));
  assert.ok(lignes.every((l) => /client/i.test(l.motif)), JSON.stringify(lignes));
});

test('l’import dit « client » dans son en-tête, et lit encore l’ancien nom de la colonne', async () => {
  const { db, a } = monde();
  const modele = await (await (modeleImport as unknown as () => Promise<Response> | Response)()).text();
  assert.ok(modele.startsWith('client_email;'), modele.slice(0, 40));
  const ancien = modele.replace('client_email', 'viewer_email');
  const r = await analyserImport(db, a.id, ancien);
  assert.equal(r.fatal, undefined);
  assert.equal(r.lignes.length, 2, 'l’en-tête ne doit pas être lu comme une ligne de données');
});

test('un document sans fichier : le client a le retour et qui joindre, au nom de son cabinet', async () => {
  const { db, a, env } = monde();
  db.exec("INSERT INTO reglage (tenant_id, cle, valeur) VALUES (?, 'conseiller_telephone', '01 00 00 00 00') ON CONFLICT(tenant_id, cle) DO UPDATE SET valeur = excluded.valeur", a.id);
  db.exec("INSERT INTO reglage (tenant_id, cle, valeur) VALUES (?, 'conseiller_nom', 'Dominique <Test>') ON CONFLICT(tenant_id, cle) DO UPDATE SET valeur = excluded.valeur", a.id);
  const r = await envoyer(env, { url: '/fichiers/document/inconnu', hote: a.hote, cookie: ouvrirSession(db, a.viewerCompte) });
  assert.equal(r.statut, 404);
  assert.match(r.texte, /href="\/espace\/rapports"/);
  assert.match(r.texte, /href="tel:0100000000"/);
  assert.match(r.texte, /Dominique &lt;Test&gt;, /);
});
