// 12. La journée et les personnes (recette du gérant, lot 3). La page « Aujourd'hui » range ce qu'il reste à faire ; ses gestes
// restent chez le cabinet ; une personne n'a qu'une fiche ; les fichiers exportés se lisent dans un tableur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appliquerMigration, baseNeuve, empreinte } from './support/d1.ts';
import { ouvrirSession, troisCabinets } from './support/monde.ts';
import { envoyer, environnement, reseau } from './support/serveur.ts';
import { agir, journee, plusJours, potentielProspects } from '../src/lib/journee';
import { creerViewer } from '../src/lib/gestion';
import { contactDuViewer } from '../src/lib/personnes';
import { exportContact, exportSuivi } from '../src/lib/export';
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
  const cookie = ouvrirSession(db, a.associe);
  const api = (methode: string, url: string, json: unknown = {}) => envoyer(env, { methode, url, hote: a.hote, cookie, json });
  return { db, a, b, env, cookie, api };
}

test('une tâche sans contact s’ajoute en une ligne et se range par date : en retard, aujourd’hui, semaine, plus tard, sans date', async () => {
  const { db, a } = monde();
  db.exec('DELETE FROM sujet WHERE tenant_id = ?', a.id);
  for (const [texte, echeance] of [['hier', plusJours(JOUR, -1)], ['ce jour', JOUR], ['bientôt', plusJours(JOUR, 7)], ['loin', plusJours(JOUR, 8)], ['un jour', '']]) {
    assert.deepEqual(await agir(db, a.id, formulaire({ action: 'tache_ajouter', texte, echeance, responsable_id: a.donnees.membre }), JOUR), { ok: 'tache_ajoutee' });
  }
  db.exec('UPDATE contact SET relance = ? WHERE id = ?', JOUR, a.donnees.contact);
  const j = await journee(db, a.id, JOUR);
  assert.deepEqual(j.retard.map((x) => x.texte), ['hier']);
  assert.deepEqual(j.aujourdhui.map((x) => [x.genre, x.texte]), [['tache', 'ce jour'], ['relance', 'Rappeler']]);
  assert.deepEqual(j.semaine.map((x) => x.texte), ['bientôt']);
  assert.deepEqual(j.plusTard.map((x) => x.texte), ['loin']);
  assert.deepEqual(j.sansDate.map((x) => x.texte), ['un jour']);
  assert.equal(j.retard[0].contactId, null);
  assert.equal(j.retard[0].responsable?.nom, 'Membre A');

  // « Fait » la retire de la journée et date sa clôture.
  assert.deepEqual(await agir(db, a.id, formulaire({ action: 'tache_faite', id: j.retard[0].id }), JOUR), { ok: 'tache_faite' });
  assert.equal((await journee(db, a.id, JOUR)).retard.length, 0);
  assert.equal(db.un<{ fait_le: string }>('SELECT fait_le FROM sujet WHERE id = ?', j.retard[0].id)!.fait_le, JOUR);
});

test('les gestes de la page « Aujourd’hui » ne touchent jamais un autre cabinet', async () => {
  const { db, a, b } = monde();
  const avant = empreinte(db);
  const d = b.donnees;
  const essais: Record<string, string>[] = [
    { action: 'tache_faite', id: d.sujet },
    { action: 'tache_supprimer', id: d.sujet },
    { action: 'tache_modifier', id: d.sujet, texte: 'volée' },
    { action: 'relance_faite', id: d.contact },
    { action: 'tache_ajouter', texte: 'x', contact_id: d.contact },
    { action: 'tache_ajouter', texte: 'x', responsable_id: d.membre },
    { action: 'echange_noter', contact_id: d.contact, type: 'tel' },
  ];
  for (const e of essais) assert.ok('erreur' in (await agir(db, a.id, formulaire(e), JOUR)), JSON.stringify(e));
  assert.equal(empreinte(db), avant);
});

test('un échange à venir est refusé ; un échange noté met à jour la fiche', async () => {
  const { db, a } = monde();
  const id = a.donnees.contact;
  assert.ok('erreur' in (await agir(db, a.id, formulaire({ action: 'echange_noter', contact_id: id, type: 'tel', date: plusJours(JOUR, 3) }), JOUR)));
  assert.deepEqual(await agir(db, a.id, formulaire({ action: 'echange_noter', contact_id: id, type: 'tel', note: 'vu' }), JOUR), { ok: 'echange_note' });
  assert.equal(db.un<{ d: string }>('SELECT dernier_echange AS d FROM contact WHERE id = ?', id)!.d, JOUR);
});

test('un client créé a sa fiche de relation ; un contact de même adresse est rattaché, pas doublé', async () => {
  const { db, a } = monde();
  const creer = async (email: string) => {
    const r = await creerViewer(db, a.id, formulaire({ prenom: 'Lise', nom: 'Aubry', email }), null);
    assert.ok('id' in r, JSON.stringify(r));
    return r.id;
  };
  const neuf = await creer('lise@exemple.test');
  const fiche = db.un<{ nom: string; prenom: string; etape: string }>('SELECT nom, prenom, etape FROM contact WHERE id = ?', (await contactDuViewer(db, a.id, neuf))!)!;
  assert.deepEqual({ ...fiche }, { nom: 'Aubry', prenom: 'Lise', etape: 'signe' });

  db.exec("UPDATE contact SET email = 'deja@exemple.test' WHERE id = ?", a.donnees.contact);
  const avant = db.compte('contact', 'tenant_id = ?', a.id);
  const lie = await creer('deja@exemple.test');
  assert.equal(await contactDuViewer(db, a.id, lie), a.donnees.contact);
  assert.equal(db.compte('contact', 'tenant_id = ?', a.id), avant);
  assert.deepEqual(db.tous<{ type: string }>('SELECT type FROM contact_type WHERE contact_id = ?', a.donnees.contact).map((x) => x.type), ['client']);
});

test('migration 0022 : les tâches sont conservées, chaque client existant reçoit une fiche', () => {
  const db = baseNeuve('0021');
  const t = 'tenant-m';
  db.exec("INSERT INTO tenant (id, nom, cree_le) VALUES (?, 'Cabinet M', '2026-01-01')", t);
  db.exec("INSERT INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif, marqueur) VALUES (?, 'type_contact', 'client', 'Client', 1, 1, 'client')", t);
  db.exec("INSERT INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif) VALUES (?, 'metier', 'avocat', 'Avocat', 1, 1)", t);
  for (const [id, email] of [['u1', 'connu@m.test'], ['u2', 'inconnu@m.test']]) {
    db.exec("INSERT INTO utilisateur (id, tenant_id, email, nom, role, actif, cree_le) VALUES (?, ?, ?, ?, 'viewer', 1, '2026-01-01')", id, t, email, `Nom ${id}`);
  }
  db.exec("INSERT INTO contact (id, tenant_id, nom, email, cree_le, maj_le) VALUES ('c1', ?, 'Connu', 'Connu@m.test', '2026-01-01', '2026-01-01')", t);
  db.exec("INSERT INTO sujet (id, tenant_id, contact_id, texte, statut, cree_le) VALUES ('s1', ?, 'c1', 'À garder', 'afaire', '2026-01-01')", t);
  appliquerMigration(db, '0022');
  assert.equal(db.un<{ v: string }>("SELECT viewer_id AS v FROM contact WHERE id = 'c1'")!.v, 'u1');
  assert.equal(db.compte('contact', "viewer_id = 'u2'"), 1);
  assert.equal(db.compte('contact', 'tenant_id = ?', t), 2);
  assert.equal(db.un<{ texte: string }>("SELECT texte FROM sujet WHERE id = 's1'")!.texte, 'À garder');
  assert.equal(db.compte('liste_valeur', "tenant_id = ? AND liste = 'metier' AND cle = 'chef_entreprise'", t), 1);
});

test('migration 0026 : un contact devenu client avant la montée de version sort des prospects', () => {
  const db = baseNeuve('0025');
  const t = 'tenant-m';
  db.exec("INSERT INTO tenant (id, nom, cree_le) VALUES (?, 'Cabinet M', '2026-01-01')", t);
  for (const [liste, cle, marqueur] of [['type_contact', 'client', 'client'], ['type_contact', 'prospect', 'parcours'], ['type_contact', 'partenaire', null], ['etape', 'rdv', null], ['etape', 'signe', 'signe']]) {
    db.exec('INSERT INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif, marqueur) VALUES (?, ?, ?, ?, 1, 1, ?)', t, liste, cle, cle, marqueur);
  }
  const contact = (id: string, viewer: string | null, types: string[]) => {
    if (viewer) db.exec("INSERT INTO utilisateur (id, tenant_id, email, nom, role, actif, cree_le) VALUES (?, ?, ?, 'N', 'viewer', 1, '2026-01-01')", viewer, t, `${viewer}@m.test`);
    db.exec("INSERT INTO contact (id, tenant_id, nom, etape, viewer_id, cree_le, maj_le) VALUES (?, ?, 'N', 'rdv', ?, '2026-01-01', '2026-01-01')", id, t, viewer);
    for (const type of types) db.exec('INSERT INTO contact_type (tenant_id, contact_id, type) VALUES (?, ?, ?)', t, id, type);
  };
  contact('promu', 'u1', ['prospect', 'partenaire']);
  contact('les-deux', 'u2', ['prospect', 'client']);
  contact('prospect', null, ['prospect']);
  appliquerMigration(db, '0026');
  const fiche = (id: string) => ({
    etape: db.un<{ etape: string }>('SELECT etape FROM contact WHERE id = ?', id)!.etape,
    types: db.tous<{ type: string }>('SELECT type FROM contact_type WHERE contact_id = ? ORDER BY type', id).map((x) => x.type),
  });
  assert.deepEqual(fiche('promu'), { etape: 'signe', types: ['client', 'partenaire'] });
  assert.deepEqual(fiche('les-deux'), { etape: 'rdv', types: ['client', 'prospect'] }, 'un classement voulu n’est pas défait');
  assert.deepEqual(fiche('prospect'), { etape: 'rdv', types: ['prospect'] });
});

test('un nouveau prospect reçoit la première étape du parcours ; un prescripteur n’en reçoit pas', async () => {
  const { db, api } = monde();
  const creer = async (types: string[]) => {
    const r = await api('POST', '/api/suivi/contact', { nom: 'Neuf', types });
    assert.equal(r.statut, 201, r.texte);
    return db.un<{ etape: string | null }>('SELECT etape FROM contact WHERE id = ?', (JSON.parse(r.texte) as { item: { id: string } }).item.id)!.etape;
  };
  assert.equal(await creer(['prospect']), 'contact');
  assert.equal(await creer(['prescripteur']), null);
});

test('le potentiel des prospects ne compte ni les clients ni les sorties du parcours', async () => {
  const { db, a } = monde();
  db.exec('UPDATE contact SET avoirs_cents = 100000 WHERE tenant_id = ?', a.id);
  assert.deepEqual({ ...(await potentielProspects(db, a.id)) }, { cents: 100000, fiches: 1 });
  db.exec("UPDATE contact SET etape = 'perdu' WHERE id = ?", a.donnees.contact);
  assert.deepEqual({ ...(await potentielProspects(db, a.id)) }, { cents: 0, fiches: 0 });
});

test('exports : euros, dates en jour/mois/année, libellés et noms ; une tâche sans contact y figure', async () => {
  const { db, a } = monde();
  db.exec("UPDATE contact SET avoirs_cents = -123456, avoirs_le = '2026-03-09', responsable_id = ? WHERE id = ?", a.donnees.membre, a.donnees.contact);
  await agir(db, a.id, formulaire({ action: 'tache_ajouter', texte: 'Sans personne', echeance: '2026-07-14' }), JOUR);
  const contacts = await exportSuivi(db, a.id, 'contacts');
  assert.match(contacts, /avoirs_eur/);
  assert.match(contacts, /;-1234,56;09\/03\/2026;/, 'un montant négatif reste un nombre');
  assert.match(contacts, /;Membre A;/);
  assert.doesNotMatch(contacts, /avoirs_cents|responsable_id|2026-03-09/);
  const taches = await exportSuivi(db, a.id, 'sujets');
  assert.match(taches, /Sans personne;À faire;14\/07\/2026/);
  const un = (await exportContact(db, a.id, a.donnees.contact))!.csv;
  assert.match(un, /avoirs_eur;;;-1234,56/);
  assert.match(un, /echange;[^;]+;01\/05\/2026;/);
});
