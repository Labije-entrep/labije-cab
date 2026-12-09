// Un message du formulaire public devient un contact (prospect, première étape, origine « Site internet ») et une tâche
// « Rappeler » à deux jours. Une adresse déjà connue du cabinet ne crée pas de doublon : la tâche s'ajoute à sa fiche.
// La route est publique : le nombre de demandes enregistrées par heure et par cabinet est borné.

import type { Base, Requete } from './db';
import { plusJours } from './journee';
import { cleMarquee, valeursDe } from './listes';
import { MARQUEUR } from './marqueurs';
import { modulesDuTenant } from './modules';
import { statutDeCreation } from './passerelle';
import { incrementerVersion } from './version';

export const DEMANDES_PAR_HEURE = 10;
export const ORIGINE_TACHE_SITE = 'site';
export const ORIGINE_CONTACT_SITE = 'Site internet';

export interface Demande {
  nom: string;
  email: string;
  telephone: string;
  objet: string;
  message: string;
}

export interface Enregistrement {
  enregistree: boolean;
  /** Un accusé de réception peut partir : demande enregistrée, et aucune autre de cette adresse depuis un jour. */
  accuser: boolean;
}

const uneLigne = (s: string): string => s.replace(/\s+/g, ' ').trim();

export async function enregistrerDemande(db: Base, tenantId: string, d: Demande, aujourdhui: string, maintenant = new Date()): Promise<Enregistrement> {
  const refus: Enregistrement = { enregistree: false, accuser: false };
  // Sans le module de suivi, le cabinet ne verrait jamais la fiche : le courriel reste seul, comme avant.
  if (!(await modulesDuTenant(db, tenantId)).pilotage) return refus;
  const depuis = (heures: number) => new Date(maintenant.getTime() - heures * 3_600_000).toISOString();
  const recentes = await db
    .prepare('SELECT COUNT(*) AS n FROM sujet WHERE tenant_id = ? AND origine = ? AND cree_le > ?')
    .bind(tenantId, ORIGINE_TACHE_SITE, depuis(1))
    .first<{ n: number }>();
  if ((recentes?.n ?? 0) >= DEMANDES_PAR_HEURE) return refus;
  const statut = await statutDeCreation(db, tenantId);
  if (!statut) return refus;

  const horodatage = maintenant.toISOString();
  const connu = await db
    .prepare('SELECT id FROM contact WHERE tenant_id = ? AND lower(email) = lower(?) ORDER BY archive, (viewer_id IS NULL), cree_le, id LIMIT 1')
    .bind(tenantId, d.email)
    .first<{ id: string }>();
  const id = connu?.id ?? crypto.randomUUID();
  const dejaCeJour = connu
    ? await db
        .prepare('SELECT 1 AS ok FROM sujet WHERE tenant_id = ? AND contact_id = ? AND origine = ? AND cree_le > ?')
        .bind(tenantId, id, ORIGINE_TACHE_SITE, depuis(24))
        .first()
    : null;

  const requetes: Requete[] = [];
  if (connu) {
    // Une fiche archivée redevient visible : la personne revient vers le cabinet.
    requetes.push(db.prepare('UPDATE contact SET archive = 0, maj_le = ? WHERE id = ? AND tenant_id = ?').bind(horodatage, id, tenantId));
  } else {
    const type = await cleMarquee(db, tenantId, 'type_contact', MARQUEUR.PARCOURS);
    const etape = type ? (await valeursDe(db, tenantId, 'etape'))[0]?.cle ?? null : null;
    requetes.push(
      db
        .prepare('INSERT INTO contact (id, tenant_id, nom, email, tel, etape, origine, cree_le, maj_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, tenantId, uneLigne(d.nom), d.email, d.telephone || null, etape, ORIGINE_CONTACT_SITE, horodatage, horodatage),
    );
    if (type) requetes.push(db.prepare('INSERT INTO contact_type (tenant_id, contact_id, type) VALUES (?, ?, ?)').bind(tenantId, id, type));
  }
  // La tâche reste courte ; le message entier se lit dans les échanges de la fiche. Sans aucun type d'échange, il reste sur la tâche.
  const types = await valeursDe(db, tenantId, 'type_echange');
  const typeEchange = (types.find((t) => t.cle === 'mail') ?? types[types.length - 1])?.cle ?? null;
  const coordonnees = connu && d.telephone ? `Téléphone indiqué : ${uneLigne(d.telephone)}\n` : '';
  const recu = `Message reçu par le site, « ${uneLigne(d.objet)} »\n${coordonnees}\n${d.message}`.slice(0, 5000);
  const titre = `Rappeler : message reçu par le site, « ${uneLigne(d.objet)} »`;
  const texte = typeEchange ? titre : `${titre}\n${d.message}`.slice(0, 2000);
  if (typeEchange) {
    requetes.push(
      db.prepare('INSERT INTO echange (id, tenant_id, contact_id, date, type, note, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), tenantId, id, aujourdhui, typeEchange, recu, horodatage),
      db.prepare('UPDATE contact SET dernier_echange = ?, type_echange = ?, maj_le = ? WHERE id = ? AND tenant_id = ? AND (dernier_echange IS NULL OR dernier_echange <= ?)')
        .bind(aujourdhui, typeEchange, horodatage, id, tenantId, aujourdhui),
    );
  }
  requetes.push(
    db
      .prepare('INSERT INTO sujet (id, tenant_id, contact_id, texte, statut, echeance, origine, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), tenantId, id, texte, statut, plusJours(aujourdhui, 2), ORIGINE_TACHE_SITE, horodatage),
  );
  await db.batch(requetes);
  await incrementerVersion(db, tenantId);
  return { enregistree: true, accuser: !dejaCeJour };
}
