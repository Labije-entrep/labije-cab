// Le rapport trimestriel : les chiffres tirés des arrêtés (jamais saisis, jamais devinés), le brouillon, la publication et le
// journal des remises. Une donnée absente est omise. Le rendu PDF est dans rapport-pdf.ts. L'appelant a vérifié que le client
// (viewer) est de son cabinet ; chaque lecture reste bornée au locataire.

import {
  ciblesDuViewer, ficheDuViewer, mouvementsDuViewer, pointsDuViewer, portefeuillesDuViewer,
  type Base, type Ligne, type Tenant, type Utilisateur,
} from './db';
import { performances, pointsConsolides, repartition, type Performances } from './espace';
import { cleLogoDuCabinet, supprimer, type Bucket } from './fichiers';
import { dateCourte } from './format';
import { aujourdhuiParis } from './dates';
import { libellesDe } from './listes';
import { courrielRapport } from './courriels';
import { creerMailer, envDe } from './mail';
import { noterIncident } from './incidents';
import { debutTrimestre, finTrimestre, libelleTrimestre } from './trimestre';
import { rendrePdf, type Logo } from './rapport-pdf';

export const CATEGORIE_TRIMESTRIEL = 'trimestriel';
/** Un PDF conservé en base (rapport fabriqué ici) : document.cle_fichier commence ainsi. */
export const PREFIXE_BASE = 'base:';
export const LIMITE_COMMENTAIRE = 4000;

// ---------------------------------------------------------------- le conseiller montré au client

export interface Conseiller {
  nom: string | null;
  telephone: string | null;
  email: string | null;
}

/** Les coordonnées saisies dans Réglages > Identité ; à défaut, le téléphone et l’e-mail de la page Contact du site. */
export async function conseillerDe(db: Base, tenantId: string): Promise<Conseiller> {
  const { results } = await db
    .prepare("SELECT cle, valeur FROM reglage WHERE tenant_id = ? AND cle IN ('conseiller_nom', 'conseiller_telephone', 'conseiller_email')")
    .bind(tenantId)
    .all<{ cle: string; valeur: string }>();
  const lu = new Map(results.map((r) => [r.cle, r.valeur]));
  let telephone = lu.get('conseiller_telephone') || null;
  let email = lu.get('conseiller_email') || null;
  if (!telephone || !email) {
    // À défaut, les coordonnées publiées sur la page Contact : le client a toujours un moyen de joindre le cabinet.
    const page = await db
      .prepare("SELECT contenu_json FROM page_contenu WHERE tenant_id = ? AND cle = 'contact' AND langue = 'fr'")
      .bind(tenantId)
      .first<{ contenu_json: string }>();
    const texte = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    try {
      const c = (JSON.parse(page?.contenu_json ?? '{}') as { coordonnees?: { telephone?: unknown; email?: unknown } }).coordonnees;
      telephone ??= texte(c?.telephone);
      email ??= texte(c?.email);
    } catch {
      // Page illisible : seules les coordonnées saisies dans les réglages sont montrées.
    }
  }
  return { nom: lu.get('conseiller_nom') || null, telephone, email };
}

// ---------------------------------------------------------------- les chiffres

export interface ClasseRapport {
  nom: string;
  montantCents: number;
  partBp: number;
  cibleBp: number | null;
  ecartBp: number | null;
}

export interface DonneesRapport {
  cabinet: string;
  client: string;
  mandat: string | null;
  trimestre: string;
  libelle: string;
  debut: string;
  fin: string;
  /** Jour d'établissement : ce qui n'est pas daté du trimestre (en cours, cibles, liquidités) est celui de ce jour, et le dit. */
  etabliLe: string;
  /** Le client a plusieurs portefeuilles : chaque tableau de répartition dit lequel. */
  plusieursPortefeuilles: boolean;
  /** Date du dernier arrêté jusqu'à la fin du trimestre, et la valeur à cette date. */
  arreteLe: string | null;
  valeurCents: number | null;
  perf: Performances;
  historique: { date: string; valeurCents: number }[];
  portefeuilles: { libelle: string; arreteLe: string; classes: ClasseRapport[] }[];
  regle: string | null;
  realises: { date: string; libelle: string; montantCents: number | null }[];
  enCours: { libelle: string; statut: string; montantCents: number | null }[];
  prochainPoint: string | null;
  honoraires: { date: string; libelle: string | null; montantCents: number }[];
  honorairesAnneeCents: number;
  liquiditesCents: number | null;
  conseiller: Conseiller;
  commentaire: string;
}

export interface Preparation {
  donnees: DonneesRapport;
  /** Empêche la publication : le rapport ne dirait rien du trimestre. */
  bloquant: string | null;
  /** À lire avant de publier. */
  avertissements: string[];
  /** Portefeuilles sans répartition conservée à la date de leur arrêté : omise du rapport tant que l'arrêté n'est pas saisi. */
  repartitionsManquantes: { portefeuilleId: string; libelle: string; date: string }[];
}

export async function preparerRapport(
  db: Base, tenant: Tenant, viewer: Utilisateur, trimestre: string, commentaire: string, etabliLe = aujourdhuiParis(),
): Promise<Preparation | null> {
  const debut = debutTrimestre(trimestre);
  const fin = finTrimestre(trimestre);
  if (!debut || !fin) return null;
  const [fiche, portefeuilles, bruts, mouvements, conseiller] = await Promise.all([
    ficheDuViewer(db, tenant.id, viewer.id),
    portefeuillesDuViewer(db, tenant.id, viewer.id),
    pointsDuViewer(db, tenant.id, viewer.id),
    mouvementsDuViewer(db, viewer.id),
    conseillerDe(db, tenant.id),
  ]);
  const points = pointsConsolides(bruts).filter((p) => p.date <= fin);
  const dernier = points.length ? points[points.length - 1] : null;
  const avertissements: string[] = [];
  const bloquant = !dernier || dernier.date < debut
    ? `Aucun arrêté daté du ${libelleTrimestre(trimestre)} : saisissez-en un (au ${dateCourte(fin)}) avant de publier le rapport.`
    : null;
  if (!bloquant && dernier!.date < fin) {
    avertissements.push(`Le dernier arrêté du trimestre est daté du ${dateCourte(dernier!.date)}, pas du ${dateCourte(fin)} : les chiffres s'arrêtent à cette date.`);
  }
  // Un portefeuille archivé sort des totaux, y compris d'un trimestre où il comptait : on le dit.
  const tous = await portefeuillesDuViewer(db, tenant.id, viewer.id, true);
  const tousPoints = tous.some((p) => p.archive) ? await pointsDuViewer(db, tenant.id, viewer.id, null, true) : [];
  for (const p of tous.filter((x) => x.archive)) {
    if (tousPoints.some((x) => x.portefeuille_id === p.id && x.date >= debut && x.date <= fin)) {
      avertissements.push(`« ${p.libelle} », archivé, avait un arrêté dans ce trimestre : il n'est pas compté dans le rapport.`);
    }
  }

  // La répartition est celle conservée à la date de l'arrêté de chaque portefeuille, jamais celle d'aujourd'hui.
  const { results: instantanes } = await db
    .prepare(
      `SELECT r.portefeuille_id, r.date, r.classe, r.montant_cents FROM repartition_arretee r
         JOIN portefeuille p ON p.id = r.portefeuille_id WHERE p.tenant_id = ? AND p.viewer_id = ? ORDER BY r.classe`,
    )
    .bind(tenant.id, viewer.id)
    .all<{ portefeuille_id: string; date: string; classe: string; montant_cents: number }>();
  const nomClasse = (await libellesDe(db, tenant.id, 'classe_actif')).lire;
  const nomStatut = (await libellesDe(db, tenant.id, 'statut_mouvement')).lire;
  const details: DonneesRapport['portefeuilles'] = [];
  const repartitionsManquantes: Preparation['repartitionsManquantes'] = [];
  for (const p of portefeuilles) {
    const siens = bruts.filter((x) => x.portefeuille_id === p.id && x.date <= fin);
    const sien = siens.length ? siens[siens.length - 1].date : null;
    if (!bloquant && sien && sien < debut) avertissements.push(`« ${p.libelle} » n'a pas d'arrêté dans le trimestre : sa valeur du ${dateCourte(sien)} est reportée.`);
    const date = sien && sien >= debut ? sien : null;
    const rangees = instantanes.filter((x) => x.portefeuille_id === p.id && x.date === date);
    if (!date || !rangees.length) {
      // Rien à réclamer à un portefeuille qui n'a jamais eu de lignes.
      if (!bloquant && instantanes.some((x) => x.portefeuille_id === p.id)) {
        repartitionsManquantes.push({ portefeuilleId: p.id, libelle: p.libelle, date: date ?? fin });
      }
      continue;
    }
    const classes = repartition(
      rangees.map((x) => ({ classe: x.classe, valorisation_cents: x.montant_cents }) as Ligne),
      await ciblesDuViewer(db, tenant.id, viewer.id, p.id),
    );
    details.push({
      libelle: p.libelle,
      arreteLe: date,
      classes: classes.map((c) => ({ nom: nomClasse(c.classe), montantCents: c.montant, partBp: c.partBp, cibleBp: c.cibleBp, ecartBp: c.ecartBp })),
    });
  }

  const { results: honoraires } = await db
    .prepare('SELECT date, libelle, montant_cents FROM honoraire WHERE viewer_id = ? AND date >= ? AND date <= ? ORDER BY date, id')
    .bind(viewer.id, `${fin.slice(0, 4)}-01-01`, fin)
    .all<{ date: string; libelle: string | null; montant_cents: number }>();

  const donnees: DonneesRapport = {
    cabinet: tenant.nom,
    client: viewer.nom,
    mandat: fiche?.mandat_ref ?? null,
    trimestre,
    libelle: libelleTrimestre(trimestre),
    debut,
    fin,
    etabliLe,
    plusieursPortefeuilles: portefeuilles.length > 1,
    arreteLe: dernier?.date ?? null,
    valeurCents: dernier?.valeur_cents ?? null,
    perf: performances(points, debut, fin),
    historique: points.map((p) => ({ date: p.date, valeurCents: p.valeur_cents })),
    portefeuilles: details,
    regle: fiche?.regle_reequilibrage ?? null,
    realises: mouvements
      .filter((m) => m.en_cours !== 1 && m.date >= debut && m.date <= fin)
      .reverse()
      .map((m) => ({ date: m.date, libelle: m.libelle, montantCents: m.montant_cents })),
    enCours: mouvements.filter((m) => m.en_cours === 1).map((m) => ({ libelle: m.libelle, statut: nomStatut(m.statut), montantCents: m.montant_cents })),
    prochainPoint: fiche?.prochain_point && fiche.prochain_point > fin && fiche.prochain_point >= etabliLe ? fiche.prochain_point : null,
    honoraires: honoraires.filter((h) => h.date >= debut).map((h) => ({ date: h.date, libelle: h.libelle, montantCents: h.montant_cents })),
    honorairesAnneeCents: honoraires.reduce((s, h) => s + h.montant_cents, 0),
    liquiditesCents: fiche?.liquidites_dispo_cents ?? null,
    conseiller,
    commentaire,
  };
  return { donnees, bloquant, avertissements, repartitionsManquantes };
}

/** Ce qui sera publié, résumé en une empreinte : on ne publie que ce qui a été montré (même règle que l'arrêté). */
export async function empreinteRapport(donnees: DonneesRapport): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(donnees)));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- brouillon

export async function brouillonRapport(db: Base, viewerId: string, trimestre: string): Promise<string> {
  const r = await db
    .prepare('SELECT commentaire FROM rapport_brouillon WHERE viewer_id = ? AND trimestre = ?')
    .bind(viewerId, trimestre)
    .first<{ commentaire: string }>();
  return r?.commentaire ?? '';
}

export async function enregistrerBrouillon(db: Base, viewerId: string, trimestre: string, commentaire: string): Promise<void> {
  const texte = commentaire.replace(/\r\n?/g, '\n').trim().slice(0, LIMITE_COMMENTAIRE);
  await db
    .prepare(
      `INSERT INTO rapport_brouillon (viewer_id, trimestre, commentaire, maj_le) VALUES (?, ?, ?, ?)
       ON CONFLICT (viewer_id, trimestre) DO UPDATE SET commentaire = excluded.commentaire, maj_le = excluded.maj_le`,
    )
    .bind(viewerId, trimestre, texte, new Date().toISOString())
    .run();
}

// ---------------------------------------------------------------- PDF

/** Le logo du cabinet pour le PDF : PNG ou JPEG seulement ; sans stockage ou en WebP, le nom du cabinet suffit. */
export async function logoPour(db: Base, bucket: Bucket | undefined, tenantId: string): Promise<Logo | null> {
  if (!bucket) return null;
  const cle = await cleLogoDuCabinet(db, tenantId);
  if (!cle) return null;
  const objet = await bucket.get(cle);
  const type = objet?.httpMetadata?.contentType;
  if (!objet || (type !== 'image/png' && type !== 'image/jpeg')) return null;
  return { type, octets: new Uint8Array(await new Response(objet.body).arrayBuffer()) };
}

export const pdfDe = (donnees: DonneesRapport, tenant: Tenant, logo: Logo | null, brouillon = false): Promise<Uint8Array> =>
  rendrePdf(donnees, { accent: tenant.personnalisation?.accent ?? null, logo, brouillon });

// ---------------------------------------------------------------- publication et journal

export interface Remise {
  id: string;
  viewer_id: string;
  document_id: string | null;
  titre: string;
  trimestre: string | null;
  origine: 'genere' | 'depot';
  publie_le: string;
  destinataire: string;
  prevenu_le: string | null;
}

export const titreRapport = (trimestre: string): string => `Rapport trimestriel ${libelleTrimestre(trimestre)}`;

export function requeteRemise(db: Base, r: Omit<Remise, 'prevenu_le'> & { publie_par: string | null }) {
  return db
    .prepare(
      `INSERT INTO rapport_remis (id, viewer_id, document_id, titre, trimestre, origine, publie_le, publie_par, destinataire)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(r.id, r.viewer_id, r.document_id, r.titre, r.trimestre, r.origine, r.publie_le, r.publie_par, r.destinataire);
}

/**
 * Publie le PDF fabriqué : un seul rapport par client et par trimestre (celui d'avant, fabriqué ou déposé, est remplacé). Le PDF est
 * conservé tel quel : il ne change plus, quoi qu'on saisisse ensuite. Tout se fait en une transaction.
 */
export async function publierRapport(
  db: Base,
  bucket: Bucket | undefined,
  tenant: Tenant,
  viewer: Utilisateur,
  donnees: DonneesRapport,
  pdf: Uint8Array,
  auteurId: string,
): Promise<{ remiseId: string; remplace: boolean }> {
  const { results: anciens } = await db
    .prepare('SELECT id, cle_fichier FROM document WHERE viewer_id = ? AND trimestre = ?')
    .bind(viewer.id, donnees.trimestre)
    .all<{ id: string; cle_fichier: string | null }>();
  const documentId = crypto.randomUUID();
  const remiseId = crypto.randomUUID();
  const maintenant = new Date().toISOString();
  await db.batch([
    ...anciens.map((a) => db.prepare('DELETE FROM document WHERE id = ? AND viewer_id = ?').bind(a.id, viewer.id)),
    db
      .prepare(
        'INSERT INTO document (id, viewer_id, titre, categorie, date, cle_fichier, envoye_le, portefeuille_id, trimestre) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)',
      )
      .bind(documentId, viewer.id, titreRapport(donnees.trimestre), CATEGORIE_TRIMESTRIEL, donnees.fin, `${PREFIXE_BASE}${documentId}`, maintenant, donnees.trimestre),
    db.prepare('INSERT INTO document_contenu (document_id, pdf) VALUES (?, ?)').bind(documentId, pdf),
    requeteRemise(db, {
      id: remiseId, viewer_id: viewer.id, document_id: documentId, titre: titreRapport(donnees.trimestre), trimestre: donnees.trimestre,
      origine: 'genere', publie_le: maintenant, publie_par: auteurId, destinataire: viewer.email,
    }),
    db.prepare('DELETE FROM rapport_brouillon WHERE viewer_id = ? AND trimestre = ? AND commentaire = ?').bind(viewer.id, donnees.trimestre, ''),
  ]);
  if (bucket) for (const a of anciens) await supprimer(bucket, tenant.id, a.cle_fichier);
  return { remiseId, remplace: anciens.length > 0 };
}

/** Le PDF conservé en base pour un document, ou null. */
export async function pdfEnBase(db: Base, documentId: string): Promise<Uint8Array | null> {
  const r = await db.prepare('SELECT pdf FROM document_contenu WHERE document_id = ?').bind(documentId).first<{ pdf: ArrayBuffer | number[] | Uint8Array }>();
  return r ? new Uint8Array(r.pdf as ArrayBuffer) : null;
}

/**
 * Annonce un rapport au client, au nom du cabinet, et le note au journal. Un accès suspendu n'est pas prévenu. Un envoi refusé ne
 * défait rien : l'écran le dit, et l'envoi peut être refait depuis le suivi du trimestre.
 */
export async function prevenirClient(
  locals: unknown,
  connexion: string,
  tenant: Tenant,
  viewer: Utilisateur,
  remise: { id: string; trimestre: string },
): Promise<boolean> {
  if (viewer.actif !== 1 || viewer.statut === 'archive') return false;
  const env = envDe(locals);
  const expediteur = (locals as { utilisateur?: { nom: string; role: string } | null }).utilisateur;
  const conseiller = (await conseillerDe(env.DB, tenant.id)).nom
    ?? (expediteur && (expediteur.role === 'associe' || expediteur.role === 'collaborateur') ? expediteur.nom : null);
  const { sujet, texte } = courrielRapport({ cabinet: tenant.nom, nom: viewer.nom, trimestre: libelleTrimestre(remise.trimestre), connexion, conseiller });
  try {
    await creerMailer(env, new URL(connexion).hostname).envoyer(viewer.email, sujet, texte, tenant.nom);
  } catch (e) {
    await noterIncident(env.DB, tenant.id, 'mail_refuse', `Annonce de rapport non envoyée à ${viewer.email} : ${e instanceof Error ? e.message : 'erreur'}`);
    return false;
  }
  await env.DB.prepare('UPDATE rapport_remis SET prevenu_le = ? WHERE id = ? AND viewer_id = ?').bind(new Date().toISOString(), remise.id, viewer.id).run();
  return true;
}

export async function remisesDuViewer(db: Base, viewerId: string): Promise<Remise[]> {
  const { results } = await db
    .prepare('SELECT * FROM rapport_remis WHERE viewer_id = ? ORDER BY publie_le DESC, id')
    .bind(viewerId)
    .all<Remise>();
  return results;
}

// ---------------------------------------------------------------- suivi d'un trimestre, tous clients

export interface LigneSuivi {
  id: string;
  nom: string;
  actif: number;
  /** Date du dernier arrêté saisi dans le trimestre, ou null. */
  arrete: string | null;
  brouillon: boolean;
  /** La dernière remise du trimestre, tant que son fichier est en ligne. */
  remise: Remise | null;
  /** Première ouverture du fichier par le client, ou null. */
  luLe: string | null;
}

export async function suiviTrimestre(db: Base, tenantId: string, trimestre: string): Promise<LigneSuivi[]> {
  const debut = debutTrimestre(trimestre);
  const fin = finTrimestre(trimestre);
  if (!debut || !fin) return [];
  const clients = db
    .prepare("SELECT id, nom, actif FROM utilisateur WHERE tenant_id = ? AND role = 'viewer' AND statut <> 'archive' ORDER BY nom, id")
    .bind(tenantId)
    .all<{ id: string; nom: string; actif: number }>();
  const arretes = db
    .prepare(
      `SELECT p.viewer_id, MAX(t.date) AS date FROM point t JOIN portefeuille p ON p.id = t.portefeuille_id
        WHERE p.tenant_id = ? AND p.archive = 0 AND t.date >= ? AND t.date <= ? GROUP BY p.viewer_id`,
    )
    .bind(tenantId, debut, fin)
    .all<{ viewer_id: string; date: string }>();
  const brouillons = db
    .prepare(
      `SELECT b.viewer_id FROM rapport_brouillon b JOIN utilisateur u ON u.id = b.viewer_id WHERE u.tenant_id = ? AND b.trimestre = ?`,
    )
    .bind(tenantId, trimestre)
    .all<{ viewer_id: string }>();
  const remises = db
    .prepare(
      `SELECT r.*, (SELECT MIN(c.vue_le) FROM consultation c WHERE c.viewer_id = r.viewer_id AND c.page = '/fichiers/document/' || r.document_id) AS lu_le
         FROM rapport_remis r JOIN utilisateur u ON u.id = r.viewer_id JOIN document d ON d.id = r.document_id
        WHERE u.tenant_id = ? AND r.trimestre = ? ORDER BY r.publie_le`,
    )
    .bind(tenantId, trimestre)
    .all<Remise & { lu_le: string | null }>();
  const [c, a, b, r] = await Promise.all([clients, arretes, brouillons, remises]);
  const parArrete = new Map(a.results.map((x) => [x.viewer_id, x.date]));
  const enBrouillon = new Set(b.results.map((x) => x.viewer_id));
  const parRemise = new Map(r.results.map((x) => [x.viewer_id, x]));
  return c.results.map((v) => ({
    ...v,
    arrete: parArrete.get(v.id) ?? null,
    brouillon: enBrouillon.has(v.id),
    remise: parRemise.get(v.id) ?? null,
    luLe: parRemise.get(v.id)?.lu_le ?? null,
  }));
}

/** Le journal du cabinet : les dernières remises, avec le nom du client. */
export async function journalRemises(db: Base, tenantId: string, limite = 100): Promise<(Remise & { nom: string })[]> {
  const { results } = await db
    .prepare(
      `SELECT r.*, u.nom FROM rapport_remis r JOIN utilisateur u ON u.id = r.viewer_id
        WHERE u.tenant_id = ? ORDER BY r.publie_le DESC, r.id LIMIT ?`,
    )
    .bind(tenantId, limite)
    .all<Remise & { nom: string }>();
  return results;
}
