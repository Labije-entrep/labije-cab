// La page « Aujourd'hui » du gestionnaire : ce qui est en retard, ce qui est pour aujourd'hui, ce qui vient dans la semaine, et ce
// qu'il faut surveiller. Les tâches sont les lignes de la table `sujet` (le kanban du suivi montre les mêmes) ; les relances sont la
// date « Prochaine relance » d'un contact. Chaque requête est bornée au locataire.

import { aujourdhuiParis, estFutur } from './dates';
import type { Base } from './db';
import { dateCourte, euros } from './format';
import { seuilArrete, viewersResumes, type ViewerResume } from './gestion';
import { refusValeur } from './listes';
import { statutDeCreation } from './passerelle';
import { seuilsDe } from './suivi';
import { incrementerVersion } from './version';

export interface Responsable { nom: string; initiale: string; couleur: string }
export interface Element {
  genre: 'tache' | 'relance';
  /** La tâche, ou le contact pour une relance. */
  id: string;
  texte: string;
  date: string | null;
  contactId: string | null;
  contact: string | null;
  responsableId: string | null;
  responsable: Responsable | null;
}
export interface Journee {
  retard: Element[];
  aujourdhui: Element[];
  semaine: Element[];
  plusTard: Element[];
  sansDate: Element[];
}

export const plusJours = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const NOM = "trim(c.nom || ' ' || COALESCE(c.prenom, ''))";

export async function journee(db: Base, tenantId: string, aujourdhui: string): Promise<Journee> {
  const [{ results: taches }, { results: relances }, { results: membres }] = await Promise.all([
    db
      .prepare(
        `SELECT s.id, s.texte, s.echeance AS date, s.contact_id AS contactId, ${NOM} AS contact, COALESCE(s.responsable_id, c.responsable_id) AS responsableId
           FROM sujet s LEFT JOIN contact c ON c.id = s.contact_id AND c.tenant_id = s.tenant_id
          WHERE s.tenant_id = ?1 AND s.archive = 0 AND (s.contact_id IS NULL OR c.archive = 0)
            AND s.statut NOT IN (SELECT cle FROM liste_valeur WHERE tenant_id = ?1 AND liste = 'statut_sujet' AND terminal = 1)
          ORDER BY s.echeance, s.cree_le, s.id`,
      )
      .bind(tenantId)
      .all<Omit<Element, 'genre' | 'responsable'>>(),
    db
      .prepare(
        `SELECT c.id, c.id AS contactId, ${NOM} AS contact, c.relance AS date, c.responsable_id AS responsableId
           FROM contact c WHERE c.tenant_id = ? AND c.archive = 0 AND c.relance IS NOT NULL ORDER BY c.relance, c.nom, c.id`,
      )
      .bind(tenantId)
      .all<Omit<Element, 'genre' | 'responsable' | 'texte'>>(),
    db.prepare('SELECT id, nom, initiale, couleur FROM membre WHERE tenant_id = ?').bind(tenantId).all<Responsable & { id: string }>(),
  ]);
  const parId = new Map(membres.map((m) => [m.id, { nom: m.nom, initiale: m.initiale, couleur: m.couleur }]));
  const tous: Element[] = [
    ...taches.map((t): Element => ({ ...t, genre: 'tache', responsable: parId.get(t.responsableId ?? '') ?? null })),
    ...relances.map((r): Element => ({ ...r, genre: 'relance', texte: 'Rappeler', responsable: parId.get(r.responsableId ?? '') ?? null })),
  ].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  const fin = plusJours(aujourdhui, 7);
  return {
    retard: tous.filter((x) => x.date !== null && x.date < aujourdhui),
    aujourdhui: tous.filter((x) => x.date === aujourdhui),
    semaine: tous.filter((x) => x.date !== null && x.date > aujourdhui && x.date <= fin),
    plusTard: tous.filter((x) => x.date !== null && x.date > fin),
    sansDate: tous.filter((x) => x.date === null),
  };
}

// ---------------------------------------------------------------- à surveiller

export interface Alerte { texte: string; detail: string; href: string }

/**
 * Ce qui n'est pas une tâche saisie mais demande un geste : arrêtés anciens ou absents, point d'historique qui diverge des
 * enveloppes. Les échéances propres à un client (documents réglementaires, revues) s'ajoutent à cette liste.
 */
export async function aSurveiller(db: Base, tenantId: string, clients?: ViewerResume[], aujourdhui = aujourdhuiParis()): Promise<Alerte[]> {
  const viewers = clients ?? (await viewersResumes(db, tenantId));
  const jours = (await seuilsDe(db, tenantId)).arrete;
  const seuil = seuilArrete(jours);
  const lien = (id: string, onglet: string) => `/gestionnaire/viewers/${encodeURIComponent(id)}${onglet}`;
  const alertes: Alerte[] = [];
  for (const v of viewers.filter((x) => x.actif === 1)) {
    if (!v.arrete || v.arrete < seuil) {
      alertes.push({ texte: v.nom, detail: v.arrete ? `arrêté au ${dateCourte(v.arrete)}, plus de ${jours} jours` : 'aucun arrêté', href: lien(v.id, '?onglet=arrete') });
    }
    if (v.divergence) {
      alertes.push({
        texte: v.nom,
        detail: `l’historique (${euros(v.divergence.pointCents)} au ${dateCourte(v.divergence.date)}) diffère des enveloppes (${euros(v.divergence.enveloppesCents)})`,
        href: lien(v.id, '?onglet=historique'),
      });
    }
  }
  alertes.push(...(await echeancesClients(db, tenantId, aujourdhui, lien)));
  return alertes;
}

/** Combien de jours avant une échéance elle apparaît dans « À surveiller ». */
export const PREAVIS_ECHEANCE = 30;
const ECHEANCES: [colonne: 'revue_le' | 'identite_expire_le' | 'vigilance_le', avant: string, apres: string][] = [
  ['revue_le', 'revue du profil à faire le', 'revue du profil en retard depuis le'],
  ['identite_expire_le', 'pièce d’identité à renouveler avant le', 'pièce d’identité expirée depuis le'],
  ['vigilance_le', 'vigilance anti-blanchiment à revoir le', 'vigilance anti-blanchiment en retard depuis le'],
];

/** Les échéances saisies sur la fiche des clients actifs, dépassées ou à moins de 30 jours. Une aide au suivi, rien de plus. */
async function echeancesClients(db: Base, tenantId: string, aujourdhui: string, lien: (id: string, onglet: string) => string): Promise<Alerte[]> {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.nom, f.revue_le, f.identite_expire_le, f.vigilance_le FROM fiche f
         JOIN utilisateur u ON u.id = f.utilisateur_id
        WHERE u.tenant_id = ? AND u.role = 'viewer' AND u.actif = 1 ORDER BY u.nom, u.id`,
    )
    .bind(tenantId)
    .all<{ id: string; nom: string; revue_le: string | null; identite_expire_le: string | null; vigilance_le: string | null }>();
  const limite = plusJours(aujourdhui, PREAVIS_ECHEANCE);
  return results.flatMap((r) =>
    ECHEANCES.flatMap(([colonne, avant, apres]) => {
      const d = r[colonne];
      return d && d <= limite ? [{ texte: r.nom, detail: `${d < aujourdhui ? apres : avant} ${dateCourte(d)}`, href: lien(r.id, '?onglet=fiche') }] : [];
    }),
  );
}

/**
 * Ce que les prospects pourraient confier : les montants saisis sur les contacts du parcours, hors clients et hors sorties.
 * Jamais additionné à l'encours des clients.
 */
export async function potentielProspects(db: Base, tenantId: string): Promise<{ cents: number; fiches: number }> {
  const r = await db
    .prepare(
      `SELECT COALESCE(SUM(c.avoirs_cents), 0) AS cents, COUNT(c.avoirs_cents) AS fiches FROM contact c
        WHERE c.tenant_id = ?1 AND c.archive = 0 AND c.viewer_id IS NULL
          AND EXISTS (SELECT 1 FROM contact_type t JOIN liste_valeur l ON l.tenant_id = t.tenant_id AND l.liste = 'type_contact' AND l.cle = t.type
                       WHERE t.contact_id = c.id AND t.tenant_id = ?1 AND l.marqueur = 'parcours')
          AND (c.etape IS NULL OR c.etape NOT IN (SELECT cle FROM liste_valeur WHERE tenant_id = ?1 AND liste = 'etape' AND terminal = 1))`,
    )
    .bind(tenantId)
    .first<{ cents: number; fiches: number }>();
  return r ?? { cents: 0, fiches: 0 };
}

// ---------------------------------------------------------------- gestes de la page

const texte = (v: FormDataEntryValue | null, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateOk = (s: string): boolean => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

async function duCabinet(db: Base, tenantId: string, table: 'contact' | 'membre' | 'sujet', id: string): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 AS ok FROM ${table} WHERE id = ? AND tenant_id = ?`).bind(id, tenantId).first());
}

export type Resultat = { ok: string } | { erreur: string };

export async function agir(db: Base, tenantId: string, f: FormData, aujourdhui: string): Promise<Resultat> {
  const action = texte(f.get('action'), 30);
  const id = texte(f.get('id'), 64);
  const maintenant = new Date().toISOString();
  const fin = async (code: string): Promise<Resultat> => {
    await incrementerVersion(db, tenantId);
    return { ok: code };
  };

  if (action === 'tache_ajouter' || action === 'tache_modifier') {
    const libelle = texte(f.get('texte'), 2000);
    const echeance = texte(f.get('echeance'), 10);
    const responsable = texte(f.get('responsable_id'), 64);
    if (!libelle) return { erreur: 'Écrivez la tâche avant de l’ajouter.' };
    if (echeance && !dateOk(echeance)) return { erreur: 'Date invalide.' };
    if (responsable && !(await duCabinet(db, tenantId, 'membre', responsable))) return { erreur: 'Personne en charge inconnue.' };
    if (action === 'tache_modifier') {
      if (!(await duCabinet(db, tenantId, 'sujet', id))) return { erreur: 'Tâche introuvable.' };
      await db
        .prepare('UPDATE sujet SET texte = ?, echeance = ?, responsable_id = ? WHERE id = ? AND tenant_id = ?')
        .bind(libelle, echeance || null, responsable || null, id, tenantId)
        .run();
      return fin('tache_modifiee');
    }
    const contact = texte(f.get('contact_id'), 64);
    if (contact && !(await duCabinet(db, tenantId, 'contact', contact))) return { erreur: 'Contact inconnu.' };
    const statut = await statutDeCreation(db, tenantId);
    if (!statut) return { erreur: 'Aucun statut de tâche ouvert n’est défini : réglez la liste dans Réglages, Listes.' };
    await db
      .prepare('INSERT INTO sujet (id, tenant_id, contact_id, texte, statut, echeance, responsable_id, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), tenantId, contact || null, libelle, statut, echeance || null, responsable || null, maintenant)
      .run();
    return fin('tache_ajoutee');
  }

  if (action === 'tache_faite' || action === 'tache_supprimer') {
    if (!(await duCabinet(db, tenantId, 'sujet', id))) return { erreur: 'Tâche introuvable.' };
    if (action === 'tache_supprimer') {
      await db.prepare('DELETE FROM sujet WHERE id = ? AND tenant_id = ?').bind(id, tenantId).run();
      return fin('tache_supprimee');
    }
    const clos = await db
      .prepare("SELECT cle FROM liste_valeur WHERE tenant_id = ? AND liste = 'statut_sujet' AND actif = 1 AND terminal = 1 ORDER BY ordre, cle LIMIT 1")
      .bind(tenantId)
      .first<{ cle: string }>();
    if (!clos) return { erreur: 'Aucun statut ne clôt une tâche : réglez la liste dans Réglages, Listes.' };
    await db.prepare('UPDATE sujet SET statut = ?, fait_le = ? WHERE id = ? AND tenant_id = ?').bind(clos.cle, aujourdhui, id, tenantId).run();
    return fin('tache_faite');
  }

  if (action === 'relance_faite') {
    if (!(await duCabinet(db, tenantId, 'contact', id))) return { erreur: 'Contact introuvable.' };
    await db.prepare('UPDATE contact SET relance = NULL, maj_le = ? WHERE id = ? AND tenant_id = ?').bind(maintenant, id, tenantId).run();
    return fin('relance_faite');
  }

  if (action === 'echange_noter') {
    const contact = texte(f.get('contact_id'), 64);
    const date = texte(f.get('date'), 10) || aujourdhui;
    const type = texte(f.get('type'), 40);
    const note = texte(f.get('note'), 5000);
    if (!contact || !(await duCabinet(db, tenantId, 'contact', contact))) return { erreur: 'Choisissez le contact concerné.' };
    if (!dateOk(date) || estFutur(date)) return { erreur: 'La date d’un échange ne peut pas être dans le futur.' };
    const refus = await refusValeur(db, tenantId, 'type_echange', type);
    if (refus) return { erreur: 'Choisissez le type d’échange.' };
    await db.batch([
      db
        .prepare('INSERT INTO echange (id, tenant_id, contact_id, date, type, note, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), tenantId, contact, date, type, note || null, maintenant),
      // Même règle que l'API du suivi : un échange plus ancien que le dernier noté ne le remplace pas.
      db
        .prepare('UPDATE contact SET dernier_echange = ?, type_echange = ?, maj_le = ? WHERE id = ? AND tenant_id = ? AND (dernier_echange IS NULL OR dernier_echange <= ?)')
        .bind(date, type, maintenant, contact, tenantId, date),
    ]);
    return fin('echange_note');
  }

  return { erreur: 'Demande inconnue.' };
}

export const MESSAGES_JOURNEE: Record<string, string> = {
  tache_ajoutee: 'Tâche ajoutée.',
  tache_modifiee: 'Tâche modifiée.',
  tache_faite: 'Tâche faite.',
  tache_supprimee: 'Tâche supprimée.',
  relance_faite: 'Relance retirée.',
  echange_note: 'Échange noté.',
};
