// 15. Site vitrine (recette du gérant, lot 6) : un message du site devient un contact et une tâche, l'accusé de réception ne reprend
// rien du formulaire, les photos du cabinet ne sortent que sur son adresse, et aucune mention saisie n'est perdue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseNeuve } from './support/d1.ts';
import { ouvrirSession, troisCabinets } from './support/monde.ts';
import { envoyer, environnement, reseau } from './support/serveur.ts';
import { DEMANDES_PAR_HEURE, enregistrerDemande } from '../src/lib/demandes';
import { enregistrerVitrine, MENTION_RISQUES, vitrineDe } from '../src/lib/vitrine';
import { fusionnerMentions } from '../src/lib/mentions';
import { modeleParCle, sectionsDe } from '../src/lib/site';

function monde() {
  reseau.vider();
  const db = baseNeuve();
  const cab = troisCabinets(db);
  const env = environnement(db);
  db.exec("DELETE FROM page_contenu WHERE tenant_id = ? AND cle = 'contact'", cab.A.id);
  db.exec(
    "INSERT INTO page_contenu (id, tenant_id, cle, langue, titre, contenu_json, maj_le) VALUES ('pc_v', ?, 'contact', 'fr', 'Contact', ?, '2026-01-01')",
    cab.A.id,
    JSON.stringify({ titre: 'Contact', destinataire: 'accueil@cabinet-a.test', confirmation: { delai: 'sous deux jours ouvrés' } }),
  );
  return { db, env, a: cab.A, b: cab.B };
}
const message = (extra: Record<string, string> = {}) => ({
  nom: 'Marc Delorme', email: 'marc@exemple.test', telephone: '06 00 00 00 00', objet: 'Cession ACHETEZ-ICI', message: 'Visitez http://piege.example', consentement: 'oui', ...extra,
});
const contacts = (db: ReturnType<typeof baseNeuve>, tenant: string) => db.tous<{ id: string; origine: string; etape: string | null }>('SELECT id, origine, etape FROM contact WHERE tenant_id = ? AND lower(email) = ?', tenant, 'marc@exemple.test');
const taches = (db: ReturnType<typeof baseNeuve>, tenant: string) => db.tous<{ contact_id: string; texte: string; echeance: string }>("SELECT contact_id, texte, echeance FROM sujet WHERE tenant_id = ? AND origine = 'site'", tenant);

test('un message du site crée un prospect à la première étape et une tâche « Rappeler », sans doublon ensuite', async () => {
  const { db, env, a, b } = monde();
  const avantB = db.tous('SELECT * FROM contact WHERE tenant_id = ?', b.id);
  const r = await envoyer(env, { url: '/contact', hote: a.hote, formulaire: message() });
  assert.equal(r.statut, 303);
  const [c] = contacts(db, a.id);
  assert.equal(c.origine, 'Site internet');
  assert.ok(c.etape, 'première étape du parcours');
  const [t] = taches(db, a.id);
  assert.match(t.texte, /^Rappeler/);
  // La tâche reste courte ; le message entier est dans les échanges de la fiche.
  assert.ok(!t.texte.includes('piege.example'), t.texte);
  const [e] = db.tous<{ note: string }>('SELECT note FROM echange WHERE contact_id = ?', c.id);
  assert.match(e.note, /piege\.example/);
  assert.ok(t.echeance > new Date().toISOString().slice(0, 10), 'à deux jours');
  await envoyer(env, { url: '/contact', hote: a.hote, formulaire: message({ email: 'MARC@exemple.test' }) });
  assert.equal(contacts(db, a.id).length, 1);
  assert.equal(taches(db, a.id).length, 2);
  assert.deepEqual(db.tous('SELECT * FROM contact WHERE tenant_id = ?', b.id), avantB);
});

test('l’accusé de réception ne reprend aucun texte du visiteur et ne part qu’une fois par jour et par adresse', async () => {
  const { env, a } = monde();
  await envoyer(env, { url: '/contact', hote: a.hote, formulaire: message() });
  await envoyer(env, { url: '/contact', hote: a.hote, formulaire: message() });
  const accuses = reseau.courriels().filter((m) => m.a === 'marc@exemple.test');
  assert.equal(accuses.length, 1);
  for (const interdit of ['Marc', 'ACHETEZ', 'piege.example', '06 00']) assert.ok(!`${accuses[0].sujet}\n${accuses[0].texte}`.includes(interdit), interdit);
  assert.match(accuses[0].texte, /sous deux jours ouvrés/);
  assert.equal(reseau.courriels().filter((m) => m.a === 'accueil@cabinet-a.test').length, 2);
});

test('champ piège : rien n’est écrit ni envoyé ; au-delà du plafond horaire, plus de fiche ni d’accusé', async () => {
  const { db, env, a } = monde();
  await envoyer(env, { url: '/contact', hote: a.hote, formulaire: message({ site: 'robot' }) });
  assert.equal(contacts(db, a.id).length, 0);
  assert.equal(reseau.courriels().length, 0);
  const jour = '2026-12-08';
  for (let i = 0; i < DEMANDES_PAR_HEURE; i++) {
    assert.equal((await enregistrerDemande(db, a.id, message({ email: `p${i}@exemple.test` }), jour)).enregistree, true);
  }
  assert.deepEqual(await enregistrerDemande(db, a.id, message(), jour), { enregistree: false, accuser: false });
  assert.equal(contacts(db, a.id).length, 0);
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
function depot(octets: Uint8Array, emplacement = 'portrait'): FormData {
  const f = new FormData();
  f.set('emplacement', emplacement);
  f.set('fichier', new File([octets as BlobPart], 'moi.png', { type: 'image/png' }));
  return f;
}

test('photos : contrôlées sur le contenu, servies sur la seule adresse du cabinet, interdites à un client et à la lecture', async () => {
  const { db, env, a, b } = monde();
  const url = '/gestionnaire/fichiers/photo';
  const associe = ouvrirSession(db, a.associe);
  const faux = await envoyer(env, { url, hote: a.hote, cookie: associe, multipart: depot(new TextEncoder().encode('<svg onload=alert(1)>')) });
  assert.match(faux.location ?? '', /photo=type_refuse/);
  for (const compte of [a.viewerCompte, a.lecture]) {
    await envoyer(env, { url, hote: a.hote, cookie: ouvrirSession(db, compte), multipart: depot(PNG) });
  }
  assert.equal((await vitrineDe(db, a.id)).photos.portrait, undefined);
  const ok = await envoyer(env, { url, hote: a.hote, cookie: associe, multipart: depot(PNG) });
  assert.match(ok.location ?? '', /photo=ok/);
  const servie = await envoyer(env, { url: '/photo-cabinet/portrait', hote: a.hote });
  assert.equal(servie.statut, 200);
  assert.equal(servie.entetes.get('content-type'), 'image/png');
  assert.equal((await envoyer(env, { url: '/photo-cabinet/portrait', hote: b.hote })).statut, 404);
  assert.equal((await envoyer(env, { url: '/photo-cabinet/logo_cle', hote: a.hote })).statut, 404);
  // Sans stockage de fichiers (la démonstration) : pas d'erreur, pas d'image.
  const sans = { ...env, FICHIERS: undefined } as unknown as typeof env;
  assert.equal((await envoyer(sans, { url: '/photo-cabinet/portrait', hote: a.hote })).statut, 404);
  assert.equal((await envoyer(sans, { url, hote: a.hote, cookie: associe, multipart: depot(PNG) })).statut, 503);
});

test('la présentation du cabinet : rien d’inventé, aucun texte français sous /en, rendez-vous en https seulement', async () => {
  const { db, a } = monde();
  const vide = await vitrineDe(db, a.id);
  assert.equal(vide.nom, null);
  assert.deepEqual(vide.photos, {});
  assert.equal(vide.mentionRisques, MENTION_RISQUES.fr);
  const f = new FormData();
  f.set('conseiller_nom', 'Antoine Verdier');
  f.set('conseiller_presentation', 'Texte en français');
  f.set('lien_rdv', 'javascript:alert(1)');
  assert.ok((await enregistrerVitrine(db, a.id, f)).lien_rdv);
  assert.equal((await vitrineDe(db, a.id)).nom, null, 'refus : rien n’est écrit');
  f.set('lien_rdv', 'https://agenda.exemple.test/moi');
  assert.deepEqual(await enregistrerVitrine(db, a.id, f), {});
  assert.equal((await vitrineDe(db, a.id, 'en')).presentation, null);
  assert.equal((await vitrineDe(db, a.id)).lienRdv, 'https://agenda.exemple.test/moi');
});

test('mentions légales : un intitulé répété est fusionné sans perdre de texte ; les nouvelles sections se saisissent', () => {
  const r = fusionnerMentions(
    [{ titre: 'Statut réglementaire', valeur: 'CIF.' }, { titre: 'Hébergeur', valeur: 'Cloudflare.' }],
    [{ titre: 'Statut réglementaire', texte: 'RC professionnelle.' }, { titre: 'Hébergement', texte: 'Cloudflare.' }, { titre: 'Risques', texte: 'Perte en capital.' }],
  );
  assert.deepEqual(r.champs.map((c) => c.paragraphes), [['CIF.', 'RC professionnelle.'], ['Cloudflare.']]);
  assert.deepEqual(r.sections.map((s) => s.titre), ['Risques']);
  const ids = sectionsDe(modeleParCle('approche')!, null, {}).map((s) => s.id);
  for (const id of ['piliers', 'honoraires', 'honoraires_notes', 'convictions']) assert.ok(ids.includes(id), id);
  assert.ok(sectionsDe(modeleParCle('accueil')!, null, {}).some((s) => s.id === 'situations'));
});
