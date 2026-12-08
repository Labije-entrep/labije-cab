// 11. Fiabilité (recette du gérant, lot 1). Ce que le gestionnaire relit est ce qui est écrit ; rien ne se perd ni ne se détruit
// sans qu'on le demande.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseNeuve } from './support/d1.ts';
import { ouvrirSession, troisCabinets } from './support/monde.ts';
import { envoyer, environnement, reseau } from './support/serveur.ts';
import { dateDeChamp, traiter } from '../src/lib/gestion';
import { champsManquants, MODELES } from '../src/lib/site';
import { dernierTrimestreClos } from '../src/lib/trimestre';
import { aujourdhuiParis, estFutur } from '../src/lib/dates';

const formulaire = (o: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

function monde() {
  reseau.vider();
  const db = baseNeuve();
  const a = troisCabinets(db).A;
  const env = environnement(db);
  const cookie = ouvrirSession(db, a.associe);
  const poster = (url: string, f: Record<string, string>) => envoyer(env, { url, hote: a.hote, cookie, formulaire: f });
  const api = (methode: string, url: string, json: unknown = {}) => envoyer(env, { methode, url, hote: a.hote, cookie, json });
  return { db, a, env, cookie, poster, api };
}

const contact = (db: ReturnType<typeof baseNeuve>, id: string) =>
  db.un<{ metier: string | null; etape: string | null; dernier_echange: string | null; viewer_id: string | null }>(
    'SELECT metier, etape, dernier_echange, viewer_id FROM contact WHERE id = ?', id,
  )!;

// ------------------------------------------------------------------ nouvel arrêté

test('arrêté : une valeur changée après la vérification n’est pas écrite, même sans point antérieur', async () => {
  const { db, a } = monde();
  const d = a.donnees;
  db.exec('DELETE FROM point WHERE portefeuille_id = ?', d.portefeuille);
  const saisie = (valo: string) => ({ pf: d.portefeuille, date: '2026-06-30', e0_id: d.enveloppe, l0_id: d.ligne, l0_valo: valo, e0_perf: '', valeur: '', valeur_init: '', verse: '' });
  const vu = await traiter(db, a.id, d.viewer, 'arrete', formulaire(saisie('510000,00')));
  assert.equal(vu.apercu?.valeurCents, 51_000_000);
  // Dix fois la valeur des enveloppes en base (50 000 €), sans point antérieur : l'écart est signalé.
  assert.equal(vu.apercu?.forte, true);
  assert.equal(vu.apercu?.variation?.avantCents, 5_000_000);

  const change = await traiter(db, a.id, d.viewer, 'arrete', formulaire({ ...saisie('5100000,00'), confirmer: '1', vu: vu.apercu!.empreinte! }));
  assert.equal(change.apercu?.modifie, true);
  assert.equal(change.apercu?.valeurCents, 510_000_000);
  assert.equal(db.un<{ n: number }>("SELECT COUNT(*) AS n FROM point WHERE portefeuille_id = ?", d.portefeuille)?.n, 0, 'rien n’est écrit');

  const ok = await traiter(db, a.id, d.viewer, 'arrete', formulaire({ ...saisie('5100000,00'), confirmer: '1', vu: change.apercu!.empreinte! }));
  assert.deepEqual(ok.erreurs, {});
  assert.equal(ok.apercu, undefined);
  assert.equal(db.un<{ v: number }>('SELECT valeur_cents AS v FROM point WHERE portefeuille_id = ?', d.portefeuille)?.v, 510_000_000);
});

// ------------------------------------------------------------------ valeurs de liste désactivées

test('une valeur désactivée reste lisible et ne s’efface pas quand on réenregistre la fiche', async () => {
  const { db, a, api, env, cookie } = monde();
  const id = a.donnees.contact;
  db.exec("UPDATE contact SET metier = 'avocat' WHERE id = ?", id);
  db.exec("UPDATE liste_valeur SET actif = 0 WHERE tenant_id = ? AND ((liste = 'metier' AND cle = 'avocat') OR (liste = 'type_contact' AND cle = 'prospect'))", a.id);

  const etat = (await envoyer(env, { url: '/api/suivi/etat', hote: a.hote, cookie })).json;
  assert.equal(etat.retires.metier.avocat, 'Avocat');

  // Renvoyer la même valeur, ou ajouter un type à côté du type désactivé : admis.
  assert.equal((await api('PATCH', `/api/suivi/contact/${id}`, { metier: 'avocat', types: ['prospect', 'partenaire'] })).statut, 200);
  assert.equal(contact(db, id).metier, 'avocat');
  assert.equal(db.un<{ n: number }>('SELECT COUNT(*) AS n FROM contact_type WHERE contact_id = ?', id)?.n, 2);
  // La poser sur un enregistrement qui ne la porte pas reste refusé.
  assert.equal((await api('PATCH', `/api/suivi/contact/${a.donnees.contactViewer}`, { metier: 'avocat' })).statut, 422);

  // Même règle pour le type d'un portefeuille.
  db.exec("UPDATE liste_valeur SET actif = 0 WHERE tenant_id = ? AND liste = 'type_portefeuille' AND cle = 'personne'", a.id);
  const r = await traiter(db, a.id, a.donnees.viewer, 'pf_maj', formulaire({
    n: '2', r0_id: a.donnees.portefeuille, r0_libelle: 'Patrimoine', r0_type: 'personne', r0_ordre: '0',
    r1_id: a.donnees.portefeuille2, r1_libelle: 'Holding', r1_type: 'personne', r1_ordre: '1',
  }));
  assert.deepEqual(r.erreurs, {});
});

test('une date d’ouverture connue au mois reste dans son champ et ne s’efface pas à l’enregistrement', async () => {
  const { db, a } = monde();
  const d = a.donnees;
  assert.deepEqual(['2020-09', '2016', '2020-09-14', null].map(dateDeChamp), ['2020-09-01', '2016-01-01', '2020-09-14', '']);
  const e = db.un<{ id: string; portefeuille_id: string }>('SELECT id, portefeuille_id FROM enveloppe WHERE portefeuille_id = ? LIMIT 1', d.portefeuille)!;
  db.exec("UPDATE enveloppe SET ouverte_en = '2020-09' WHERE id = ?", e.id);
  const r = await traiter(db, a.id, d.viewer, 'enveloppes', formulaire({
    pf: e.portefeuille_id, n: '1', r0_id: e.id, r0_libelle: 'Compte', r0_valo: '1000', r0_arrete: '2026-01-31', r0_ouverte: dateDeChamp('2020-09'),
  }));
  assert.deepEqual(r.erreurs, {});
  assert.equal(db.un<{ o: string }>('SELECT ouverte_en AS o FROM enveloppe WHERE id = ?', e.id)!.o, '2020-09-01');
  assert.match(readFileSync(new URL('../src/pages/gestionnaire/viewers/[id].astro', import.meta.url), 'utf8'), /dateDeChamp\(e\?\.ouverte_en\)/);
});

// ------------------------------------------------------------------ site et suppressions

test('contenus : le grand titre d’une page ne s’enregistre pas vide', async () => {
  const { db, a, poster } = monde();
  for (const m of MODELES) assert.deepEqual(champsManquants(m, { titre: '' }), [['titre', 'Titre']], m.cle);
  const avant = db.un('SELECT * FROM page_contenu WHERE id = ?', a.donnees.pageContenu);
  const r = await poster('/gestionnaire/contenus/accueil', { section: 'entete', action: 'publier', titre: '   ' });
  assert.equal(r.statut, 200, 'la page est réaffichée avec le refus');
  assert.deepEqual(db.un('SELECT * FROM page_contenu WHERE id = ?', a.donnees.pageContenu), avant);
});

test('chaque suppression des écrans du gestionnaire demande confirmation', () => {
  const source = (f: string) => readFileSync(new URL(`../src/pages/gestionnaire/${f}`, import.meta.url), 'utf8');
  const viewer = source('viewers/[id].astro');
  for (const marque of ['value="suppr_point"', 'value="suppr_mouvement"', 'value="suppr_honoraire"', 'value="pf_suppr"', 'fichiers/supprimer/']) {
    const ligne = viewer.split('\n').find((l) => l.includes('<form') && l.includes(marque));
    assert.ok(ligne?.includes('data-confirmer'), marque);
  }
  for (const marque of ['value="enveloppes"', 'value="lignes"']) {
    const avant = viewer.slice(0, viewer.indexOf(`name="action" ${marque}`));
    assert.ok(avant.slice(avant.lastIndexOf('<form')).includes('data-confirmer-cases'), marque);
  }
  for (const f of ['index.astro', 'reglages.astro', 'suivi/[id].astro']) {
    for (const l of source(f).split('\n').filter((x) => /<button[^>]*>(Retirer le logo|Supprimer)</.test(x))) assert.ok(l.includes('data-confirmer'), `${f} : ${l.trim()}`);
  }
});

// ------------------------------------------------------------------ dates

test('un fait accompli ne peut pas être daté dans le futur', async () => {
  const { db, a, api } = monde();
  const d = a.donnees;
  const demain = new Date(Date.parse(`${aujourdhuiParis()}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  assert.equal(estFutur(aujourdhuiParis()), false);
  assert.equal(estFutur(demain), true);
  assert.equal(aujourdhuiParis(new Date('2026-06-30T22:30:00Z')), '2026-07-01', 'il est déjà demain à Paris');

  const env = await traiter(db, a.id, d.viewer, 'enveloppes', formulaire({
    pf: d.portefeuille, n: '1', r0_id: d.enveloppe, r0_libelle: 'Assurance-vie', r0_valo: '50000,00', r0_ouverte: '2031-01-01', r0_arrete: demain,
  }));
  assert.ok(env.erreurs.r0_ouverte && env.erreurs.r0_arrete);
  const point = await traiter(db, a.id, d.viewer, 'point', formulaire({ pf: d.portefeuille, date: demain, valeur: '1,00', confirmer: '1' }));
  assert.ok(point.erreurs.date);

  const r = await api('POST', '/api/suivi/echange', { contact_id: d.contact, date: demain, type: 'rdv' });
  assert.equal(r.statut, 422);
  assert.match(r.json.erreur, /Prochaine relance/);
  assert.equal((await api('PATCH', `/api/suivi/contact/${d.contact}`, { relance: demain })).statut, 200, 'une relance est à venir');
});

// ------------------------------------------------------------------ promotion

test('création de l’espace client : aucun e-mail sans la case, le contact devient client et garde son estimation', async () => {
  const { db, a, env, cookie, poster } = monde();
  const id = a.donnees.contact;
  db.exec("UPDATE contact SET email = 'futur@cabinet-a.test', avoirs_cents = 85000000, avoirs_le = '2026-05-01' WHERE id = ?", id);
  const r = await poster(`/gestionnaire/passerelle/promotion/${id}`, {});
  assert.match(r.location ?? '', /pm=promu_sans_invitation/);
  assert.equal(reseau.courriels().length, 0);
  const c = contact(db, id);
  assert.ok(c.viewer_id);
  assert.equal(c.etape, 'signe');
  assert.equal(db.un<{ t: string }>('SELECT group_concat(type) AS t FROM contact_type WHERE contact_id = ?', id)?.t, 'client');
  assert.equal(db.un<{ statut: string }>('SELECT statut FROM utilisateur WHERE id = ?', c.viewer_id)?.statut, 'brouillon');

  const etat = (await envoyer(env, { url: '/api/suivi/etat', hote: a.hote, cookie })).json;
  const vu = etat.contacts.find((x: { id: string }) => x.id === id);
  assert.equal(vu.avoirs_cents, 85_000_000, 'tant qu’il n’y a pas d’arrêté, l’estimation reste');
  assert.equal(db.un<{ n: number }>('SELECT COUNT(*) AS n FROM point p JOIN portefeuille f ON f.id = p.portefeuille_id WHERE f.viewer_id = ?', c.viewer_id)?.n, 0, 'aucun faux arrêté');
});

// ------------------------------------------------------------------ accès du client

test('fiche client : inviter, suspendre (sessions coupées) puis rétablir', async () => {
  const { db, a, env, poster } = monde();
  const v = a.viewerCompte;
  const url = `/gestionnaire/viewers/${v.id}`;
  const session = ouvrirSession(db, v);
  assert.match((await poster(url, { action: 'inviter' })).location ?? '', /acces=invite$/);
  assert.equal(reseau.courriels().at(-1)?.a, v.email);

  assert.match((await poster(url, { action: 'suspendre' })).location ?? '', /acces=suspendu/);
  assert.equal(db.un<{ actif: number }>('SELECT actif FROM utilisateur WHERE id = ?', v.id)?.actif, 0);
  assert.equal(db.un<{ n: number }>('SELECT COUNT(*) AS n FROM session WHERE utilisateur_id = ?', v.id)?.n, 0);
  assert.notEqual((await envoyer(env, { url: '/espace', hote: a.hote, cookie: session })).statut, 200);
  const avant = reseau.courriels().length;
  assert.match((await poster(url, { action: 'inviter' })).location ?? '', /acces=invite_suspendu/);
  assert.equal(reseau.courriels().length, avant);

  assert.match((await poster(url, { action: 'retablir' })).location ?? '', /acces=retabli/);
  assert.equal(db.un<{ actif: number }>('SELECT actif FROM utilisateur WHERE id = ?', v.id)?.actif, 1);
});

test('fiche client : un compte en lecture seule ne peut ni inviter ni suspendre', async () => {
  const { db, a, env } = monde();
  const r = await envoyer(env, { url: `/gestionnaire/viewers/${a.viewerCompte.id}`, hote: a.hote, cookie: ouvrirSession(db, a.lecture), formulaire: { action: 'suspendre' } });
  assert.equal(r.statut, 403);
  assert.equal(db.un<{ actif: number }>('SELECT actif FROM utilisateur WHERE id = ?', a.viewerCompte.id)?.actif, 1);
});

// ------------------------------------------------------------------ échanges et tâches

test('un échange corrigé ou supprimé met à jour le dernier échange du contact ; une tâche se supprime', async () => {
  const { db, a, api } = monde();
  const d = a.donnees;
  const recent = (await api('POST', '/api/suivi/echange', { contact_id: d.contact, date: '2026-05-20', type: 'rdv' })).json.item.id;
  assert.equal(contact(db, d.contact).dernier_echange, '2026-05-20');
  assert.equal((await api('PATCH', `/api/suivi/echange/${recent}`, { date: '2026-05-10' })).statut, 200);
  assert.equal(contact(db, d.contact).dernier_echange, '2026-05-10');
  assert.equal((await api('DELETE', `/api/suivi/echange/${recent}`)).statut, 200);
  assert.equal(contact(db, d.contact).dernier_echange, '2026-05-01', 'celui qui reste');
  assert.equal((await api('DELETE', `/api/suivi/echange/${d.echange}`)).statut, 200);
  assert.equal(contact(db, d.contact).dernier_echange, null);

  assert.equal((await api('DELETE', `/api/suivi/sujet/${d.sujet}`)).statut, 200);
  assert.equal(db.un('SELECT 1 FROM sujet WHERE id = ?', d.sujet), null);
});

// ------------------------------------------------------------------ rapport trimestriel

test('le rapport proposé au dépôt est celui du dernier trimestre clos', () => {
  assert.equal(dernierTrimestreClos(new Date('2026-12-08T10:00:00Z')), '2026-T3');
  assert.equal(dernierTrimestreClos(new Date('2027-01-02T10:00:00Z')), '2026-T4');
});
