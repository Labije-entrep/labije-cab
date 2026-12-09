// Transfert d'un cabinet d'une base à une autre (src/lib/transfert.ts, scripts/transfert-cabinet.mjs) : de la démonstration du pilote à la production.
// Deux bases en mémoire avec le schéma réel : la source porte le jeu de démonstration PLUS la saisie d'un pilote ; la cible est un cabinet neuf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { baseNeuve, type BaseTest } from './support/d1.ts';
import {
  construireTransfert, GROUPES, idsDuJeuDemo, litteral, TABLES, TAILLE_MAX_INSTRUCTION,
  type Entree, type Groupe, type Ligne, type OptionsTransfert,
} from '../src/lib/transfert';

const SEEDS = readdirSync('seeds').filter((f) => f.endsWith('.sql')).map((f) => readFileSync(`seeds/${f}`, 'utf8'));
const IDS_DEMO = idsDuJeuDemo(SEEDS);

function entreeDe(db: BaseTest): Entree {
  return {
    schema: (t) => ({
      colonnes: (db.brut.prepare(`PRAGMA table_info(${t})`).all() as { name: string; notnull: number; pk: number }[]).map((c) => ({ name: c.name, notnull: c.notnull === 1, pk: c.pk })),
      fks: (db.brut.prepare(`PRAGMA foreign_key_list(${t})`).all() as { from: string; table: string }[]).map((f) => ({ from: f.from, table: f.table })),
    }),
    // Comme D1 en JSON : entiers et réels en nombres, octets en tableau de nombres.
    lignes: (t) => (db.brut.prepare(`SELECT * FROM ${t}`).all() as Record<string, unknown>[]).map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? [...v] : typeof v === 'bigint' ? Number(v) : v])) as Ligne),
  };
}

const NOW = '2026-12-09T10:00:00Z';

/** La source : le jeu de démonstration, puis ce qu'un pilote a saisi dans la démo en ligne. */
function sourceDuPilote(): BaseTest {
  const db = baseNeuve();
  for (const f of ['demo', 'recette-suivi', 'recette-cours', 'recette-site']) db.brut.exec(readFileSync(`seeds/${f}.sql`, 'utf8'));
  // Un contact créé par le pilote, suivi par un membre du jeu de démonstration, avec un échange et une tâche.
  db.exec("INSERT INTO contact (id, tenant_id, nom, prenom, email, responsable_id, etape, cree_le, maj_le) VALUES ('ct_pil_1', 'tnt_demo', 'Durand', 'Éric', 'eric@exemple.fr', 'mbr_helene', 'rdv', ?, ?)", NOW, NOW);
  db.exec("INSERT INTO contact_type (tenant_id, contact_id, type) VALUES ('tnt_demo', 'ct_pil_1', 'prospect')");
  db.exec("INSERT INTO echange (id, tenant_id, contact_id, date, type, note, cree_le) VALUES ('ech_pil_1', 'tnt_demo', 'ct_pil_1', '2026-12-08', 'rdv', 'L''échange d''hier : « à rappeler »', ?)", NOW);
  db.exec("INSERT INTO sujet (id, tenant_id, contact_id, texte, statut, cree_le) VALUES ('suj_pil_1', 'tnt_demo', 'ct_pil_1', 'Envoyer la plaquette', 'afaire', ?)", NOW);
  // Un second contact apporté par le premier (référence d'une table à elle-même), un troisième apporté par une fiche du jeu de démonstration.
  db.exec("INSERT INTO contact (id, tenant_id, nom, apporteur_id, cree_le, maj_le) VALUES ('ct_pil_2', 'tnt_demo', 'Petit', 'ct_pil_1', ?, ?)", NOW, NOW);
  db.exec("INSERT INTO contact (id, tenant_id, nom, apporteur_id, cree_le, maj_le) VALUES ('ct_pil_3', 'tnt_demo', 'Grand', 'ct_bernard', ?, ?)", NOW, NOW);
  // Un échange noté sur une fiche du jeu de démonstration : il s'y rattache, il doit être écarté avec elle.
  db.exec("INSERT INTO echange (id, tenant_id, contact_id, date, type, note, cree_le) VALUES ('ech_pil_sur_demo', 'tnt_demo', 'ct_bernard', '2026-12-08', 'tel', 'sur la fiche de démo', ?)", NOW);
  // Un compte associé créé par le pilote : un compte du cabinet ne se transfère jamais.
  db.exec("INSERT INTO utilisateur (id, tenant_id, email, nom, role, actif, cree_le) VALUES ('usr_pil_associe', 'tnt_demo', 'associe@exemple.fr', 'Associé', 'associe', 1, ?)", NOW);
  // Un client réel : compte, portefeuille, enveloppe, ligne, point, mouvement, honoraire, fiche, brouillon, rapport remis.
  db.exec("INSERT INTO utilisateur (id, tenant_id, email, nom, role, actif, cree_le) VALUES ('usr_pil_client', 'tnt_demo', 'client@exemple.fr', 'Client Réel', 'viewer', 1, ?)", NOW);
  db.exec("INSERT INTO contact (id, tenant_id, nom, viewer_id, etape, cree_le, maj_le) VALUES ('ct_pil_client', 'tnt_demo', 'Réel', 'usr_pil_client', 'client', ?, ?)", NOW, NOW);
  db.exec("INSERT INTO portefeuille (id, tenant_id, viewer_id, libelle, type, ordre, cree_le) VALUES ('pf_pil', 'tnt_demo', 'usr_pil_client', 'Patrimoine', 'personne', 0, ?)", NOW);
  db.exec("INSERT INTO enveloppe (id, portefeuille_id, libelle, valorisation_cents, arrete_le) VALUES ('env_pil', 'pf_pil', 'Assurance-vie', 10000000, '2026-11-30')");
  db.exec("INSERT INTO ligne (id, enveloppe_id, libelle, classe, valorisation_cents, arrete_le) VALUES ('lig_pil', 'env_pil', 'Fonds en euros', 'fonds_euros', 10000000, '2026-11-30')");
  db.exec("INSERT INTO point (id, portefeuille_id, date, valeur_cents, versements_cumules_cents) VALUES ('pt_pil', 'pf_pil', '2026-11-30', 10000000, 9000000)");
  db.exec("INSERT INTO mouvement (id, viewer_id, date, libelle, statut) VALUES ('mv_pil', 'usr_pil_client', '2026-11-15', 'Versement', 'execute')");
  db.exec("INSERT INTO honoraire (id, viewer_id, date, montant_cents, cree_le) VALUES ('hon_pil', 'usr_pil_client', '2026-10-01', 125000, ?)", NOW);
  db.exec("INSERT INTO fiche (utilisateur_id, mandat_ref) VALUES ('usr_pil_client', 'MAND-PIL')");
  db.exec("INSERT INTO rapport_brouillon (viewer_id, trimestre, commentaire, maj_le) VALUES ('usr_pil_client', '2026-T3', 'Un mot', ?)", NOW);
  // Un rapport généré (PDF en base) et son entrée au journal : le PDF ne passe pas par un fichier SQL.
  db.exec("INSERT INTO document (id, viewer_id, titre, categorie, date, portefeuille_id, trimestre) VALUES ('doc_pil', 'usr_pil_client', 'Rapport T3', 'rapport', '2026-12-01', 'pf_pil', '2026-T3')");
  db.exec("INSERT INTO document_contenu (document_id, pdf) VALUES ('doc_pil', ?)", new Uint8Array([37, 80, 68, 70, 0, 255]));
  db.exec("INSERT INTO rapport_remis (id, viewer_id, document_id, titre, trimestre, origine, publie_le, destinataire) VALUES ('rr_pil', 'usr_pil_client', 'doc_pil', 'Rapport T3', '2026-T3', 'genere', ?, 'client@exemple.fr')", NOW);
  // Un contenu de site et une liste, propres au cabinet.
  db.exec("INSERT INTO page_contenu (id, tenant_id, cle, langue, titre, contenu_json, maj_le) VALUES ('pg_pil', 'tnt_demo', 'a_propos', 'fr', 'À propos', '{\"texte\":\"d''apostrophe\"}', ?)", NOW);
  return db;
}

/** La cible : un cabinet neuf, créé comme la console le fait. */
function cibleNeuve(): BaseTest {
  const db = baseNeuve();
  db.exec("INSERT INTO tenant (id, nom, domaine, cree_le) VALUES ('tnt_prod', 'Cabinet réel', 'www.cabinet.fr', ?)", NOW);
  db.exec("INSERT INTO version_locataire (tenant_id, version) VALUES ('tnt_prod', 1)");
  db.exec("INSERT INTO reglage (tenant_id, cle, valeur) VALUES ('tnt_prod', 'theme', 'clair')");
  db.exec("INSERT INTO utilisateur (id, tenant_id, email, nom, role, actif, cree_le) VALUES ('usr_prod_associe', 'tnt_prod', 'gerant@cabinet.fr', 'Gérant', 'associe', 1, ?)", NOW);
  return db;
}

const options = (groupes: Groupe[], plus: Partial<OptionsTransfert> = {}): OptionsTransfert =>
  ({ groupes, tenantSource: 'tnt_demo', tenantCible: 'tnt_prod', idsJeuDemo: IDS_DEMO, date: '2026-12-09', ...plus });

test('crm : seule la saisie du pilote part, vers le cabinet d’arrivée, et le fichier s’applique sans toucher à rien d’autre', () => {
  const source = sourceDuPilote();
  const cible = cibleNeuve();
  const avant = cible.compte('utilisateur');
  const r = construireTransfert(entreeDe(source), options(['crm']));
  assert.deepEqual(r.collisions, []);
  cible.brut.exec(r.sql);

  assert.deepEqual(cible.tous<{ id: string }>("SELECT id FROM contact ORDER BY id").map((c) => c.id), ['ct_pil_1', 'ct_pil_2', 'ct_pil_3', 'ct_pil_client'], 'aucun contact du jeu de démonstration');
  assert.equal(cible.compte('contact', "tenant_id <> 'tnt_prod'"), 0);
  assert.equal(cible.compte('echange'), 1, 'l’échange noté sur une fiche de démonstration est écarté avec elle');
  assert.equal(cible.un<{ note: string }>("SELECT note FROM echange WHERE id = 'ech_pil_1'")!.note, 'L\'échange d\'hier : « à rappeler »', 'apostrophes et guillemets conservés');
  assert.equal(cible.compte('sujet'), 1);
  assert.equal(cible.compte('contact_type', "contact_id = 'ct_pil_1'"), 1);
  assert.equal(cible.compte('membre'), 0, 'les membres du jeu de démonstration restent là-bas');
  assert.equal(cible.un<{ responsable_id: string | null }>("SELECT responsable_id FROM contact WHERE id = 'ct_pil_1'")!.responsable_id, null, 'le suivi par un membre de la démonstration est vidé');
  // Les références d'un contact à un autre : gardée entre deux fiches du pilote, vidée vers une fiche de démonstration.
  assert.equal(cible.un<{ apporteur_id: string | null }>("SELECT apporteur_id FROM contact WHERE id = 'ct_pil_2'")!.apporteur_id, 'ct_pil_1');
  assert.equal(cible.un<{ apporteur_id: string | null }>("SELECT apporteur_id FROM contact WHERE id = 'ct_pil_3'")!.apporteur_id, null);
  // Sans le groupe clients, le contact d'un client n'emporte pas son compte.
  assert.equal(cible.un<{ viewer_id: string | null }>("SELECT viewer_id FROM contact WHERE id = 'ct_pil_client'")!.viewer_id, null);
  assert.equal(cible.compte('utilisateur'), avant, 'aucun compte créé');
  assert.equal(cible.un<{ version: number }>("SELECT version FROM version_locataire WHERE tenant_id = 'tnt_prod'")!.version, 2, 'le cache du cabinet est renouvelé');
  assert.ok(r.bilan.echange.jeuDemo > 0, 'les échanges du jeu de démonstration sont écartés');
  assert.equal(r.bilan.echange.orphelines, 1);
  assert.ok(r.bilan.contact.jeuDemo > 0 && r.bilan.contact.transferees === 4);
});

test('clients : comptes viewer, portefeuilles et historique partent ; jamais un compte du cabinet ni un PDF généré', () => {
  const source = sourceDuPilote();
  const cible = cibleNeuve();
  const r = construireTransfert(entreeDe(source), options(['crm', 'clients'], { emailsCible: new Set(['gerant@cabinet.fr']) }));
  assert.deepEqual(r.collisions, []);
  cible.brut.exec(r.sql);

  assert.deepEqual(cible.tous<{ email: string }>("SELECT email FROM utilisateur ORDER BY email").map((u) => u.email), ['client@exemple.fr', 'gerant@cabinet.fr'], 'le client arrive, l’associé du pilote reste là-bas, le gérant de la cible est intact');
  assert.equal(cible.un<{ viewer_id: string | null }>("SELECT viewer_id FROM contact WHERE id = 'ct_pil_client'")!.viewer_id, 'usr_pil_client', 'le contact retrouve son compte');
  for (const [table, attendu] of Object.entries({ portefeuille: 1, enveloppe: 1, ligne: 1, point: 1, mouvement: 1, honoraire: 1, fiche: 1, rapport_brouillon: 1, rapport_remis: 1 })) {
    assert.equal(cible.compte(table), attendu, table);
  }
  assert.equal(cible.compte('document'), 0, 'un rapport généré ne passe pas par le fichier SQL');
  assert.equal(cible.compte('document_contenu'), 0);
  assert.equal(cible.un<{ document_id: string | null }>("SELECT document_id FROM rapport_remis WHERE id = 'rr_pil'")!.document_id, null, 'le journal ne pointe plus un document absent');
  assert.equal(cible.un<{ valorisation_cents: number }>("SELECT valorisation_cents FROM enveloppe WHERE id = 'env_pil'")!.valorisation_cents, 10000000);
  assert.equal(cible.compte('portefeuille', "tenant_id <> 'tnt_prod'"), 0);
  assert.ok(r.avertissements.some((m) => m.includes('document')), r.avertissements.join('\n'));
  // Rien du jeu de démonstration n'est arrivé : ni compte client, ni portefeuille.
  assert.equal(cible.compte('utilisateur', "email LIKE '%demo.local'"), 0);
  assert.equal(cible.compte('portefeuille', "id LIKE 'pf_claire%'"), 0);
  // Les clés étrangères de la cible tiennent.
  assert.deepEqual(cible.brut.prepare('PRAGMA foreign_key_check').all(), []);
});

test('contenu : les textes et réglages passent, pas le thème ni les adresses du cabinet', () => {
  const source = sourceDuPilote();
  source.exec("INSERT OR REPLACE INTO reglage (tenant_id, cle, valeur) VALUES ('tnt_demo', 'theme', 'maison'), ('tnt_demo', 'hote_public', 'demo.exemple.fr'), ('tnt_demo', 'nom_affiche', 'Mon cabinet')");
  const cible = cibleNeuve();
  const r = construireTransfert(entreeDe(source), options(['contenu']));
  cible.brut.exec(r.sql);
  assert.equal(cible.un<{ valeur: string }>("SELECT valeur FROM reglage WHERE tenant_id = 'tnt_prod' AND cle = 'theme'")!.valeur, 'clair', 'le thème de la cible reste celui de la cible');
  assert.equal(cible.compte('reglage', "cle = 'hote_public'"), 0);
  assert.equal(cible.un<{ valeur: string }>("SELECT valeur FROM reglage WHERE cle = 'nom_affiche'")!.valeur, 'Mon cabinet');
  assert.equal(cible.un<{ contenu_json: string }>("SELECT contenu_json FROM page_contenu WHERE id = 'pg_pil'")!.contenu_json, '{"texte":"d\'apostrophe"}');
  assert.ok(cible.compte('page_contenu') > 1, 'une page du jeu de démonstration, réécrite par le pilote, part avec lui');
});

test('un identifiant ou un courriel déjà présent dans la cible refuse tout le transfert', () => {
  const source = sourceDuPilote();
  const r = construireTransfert(entreeDe(source), options(['crm', 'clients'], { idsCible: { contact: new Set(['ct_pil_2']) }, emailsCible: new Set(['client@exemple.fr']) }));
  assert.equal(r.sql, '', 'aucun fichier à appliquer');
  assert.equal(r.collisions.length, 2, r.collisions.join('\n'));
  assert.ok(r.collisions.some((c) => c.includes('ct_pil_2')) && r.collisions.some((c) => c.includes('client@exemple.fr')));
});

test('garder le jeu de démonstration : tout part, et le fichier s’applique aussi', () => {
  const source = sourceDuPilote();
  const cible = cibleNeuve();
  const r = construireTransfert(entreeDe(source), options(['crm', 'clients'], { idsJeuDemo: new Set() }));
  cible.brut.exec(r.sql);
  assert.ok(cible.compte('contact') >= 10 && cible.compte('portefeuille') >= 3);
  assert.deepEqual(cible.brut.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(cible.compte('contact', "tenant_id <> 'tnt_prod'"), 0, 'les fiches de l’autre cabinet de la source ne partent jamais');
});

test('une ligne trop volumineuse pour D1 est écartée et signalée', () => {
  const source = sourceDuPilote();
  source.exec("UPDATE contact SET notes = ? WHERE id = 'ct_pil_1'", 'x'.repeat(TAILLE_MAX_INSTRUCTION + 10));
  const r = construireTransfert(entreeDe(source), options(['crm']));
  assert.ok(r.avertissements.some((m) => m.includes('ct_pil_1') && m.includes('volumineuse')));
  assert.ok(!r.sql.includes("'ct_pil_1', 'tnt_prod'"));
});

test('littéraux SQL : apostrophes doublées, octets en hexadécimal, NULL, nombres', () => {
  assert.equal(litteral("l'été"), "'l''été'");
  assert.equal(litteral(null), 'NULL');
  assert.equal(litteral(12), '12');
  assert.equal(litteral(-3.5), '-3.5');
  assert.equal(litteral([0, 15, 255]), "X'000fff'");
  assert.throws(() => litteral(Number.NaN));
});

test('garde-fous du jeu de tables : ordre des INSERT conforme aux clés étrangères, et aucune table à cabinet oubliée', () => {
  const db = baseNeuve();
  const e = entreeDe(db);
  const rang = new Map(TABLES.map((t, i) => [t.nom, i]));
  for (const t of TABLES) {
    for (const f of e.schema(t.nom).fks) {
      if (f.table === 'tenant' || f.table === t.nom) continue;
      const r = rang.get(f.table);
      // Un parent hors liste (jamais transféré) est admis : la référence sera vidée ou la ligne écartée.
      if (r !== undefined) assert.ok(r < rang.get(t.nom)!, `${t.nom} dépend de ${f.table}, qui doit venir avant`);
    }
  }
  // Toute table portant un cabinet est soit transférable, soit écartée en connaissance de cause : une nouvelle table oblige à choisir.
  const ECARTEES = new Set([
    'bon_a_facturer', 'contrat', 'document_interne', 'domaine', 'envoi_automatique', 'evenement', 'import_csv', 'incident', 'ligne_libre',
    'parrainage', 'remise_ponctuelle', 'suspension', 'version_locataire',
  ]);
  const tables = (db.brut.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'").all() as { name: string }[]).map((r) => r.name);
  const connues = new Set([...TABLES.map((t) => t.nom), ...ECARTEES]);
  for (const nom of tables) {
    const aTenant = e.schema(nom).colonnes.some((c) => c.name === 'tenant_id');
    if (aTenant) assert.ok(connues.has(nom), `la table ${nom} porte un cabinet : la classer dans TABLES (src/lib/transfert.ts) ou dans les tables écartées de ce test`);
  }
  for (const t of TABLES) assert.ok(tables.includes(t.nom), `${t.nom} n'existe plus dans le schéma`);
  assert.deepEqual([...new Set(TABLES.map((t) => t.groupe))].sort(), [...GROUPES].sort(), 'chaque groupe a au moins une table');
});

test('un transfert sans groupe, ou sans cabinet, est refusé', () => {
  const source = sourceDuPilote();
  assert.throws(() => construireTransfert(entreeDe(source), options([])), /Aucun groupe/);
  assert.throws(() => construireTransfert(entreeDe(source), options(['crm'], { tenantCible: '' })), /Cabinet source et cabinet cible/);
});
