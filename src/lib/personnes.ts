// Une personne = une fiche. Un client (compte `viewer`) a toujours sa fiche de relation (`contact.viewer_id`) : créée avec lui,
// ou rattachée si un contact porte déjà son adresse. La promotion d'un contact (passerelle.ts) fait le même lien dans l'autre sens.

import type { Base, Requete } from './db';
import { cleMarquee } from './listes';
import { MARQUEUR } from './marqueurs';

/** Les requêtes à joindre à la transaction qui crée le compte `viewerId`. */
export async function requetesFicheRelation(
  db: Base,
  tenantId: string,
  viewerId: string,
  p: { nom: string; prenom: string | null; email: string },
  maintenant: string,
): Promise<Requete[]> {
  const typeClient = await cleMarquee(db, tenantId, 'type_contact', MARQUEUR.CLIENT);
  const typeParcours = await cleMarquee(db, tenantId, 'type_contact', MARQUEUR.PARCOURS);
  const etape = await cleMarquee(db, tenantId, 'etape', MARQUEUR.SIGNE);
  const existant = await db
    .prepare('SELECT id FROM contact WHERE tenant_id = ? AND lower(email) = ? AND viewer_id IS NULL ORDER BY archive, cree_le, id LIMIT 1')
    .bind(tenantId, p.email.toLowerCase())
    .first<{ id: string }>();
  const id = existant?.id ?? crypto.randomUUID();
  const requetes: Requete[] = existant
    ? [
        db
          .prepare('UPDATE contact SET viewer_id = ?, etape = COALESCE(?, etape), archive = 0, maj_le = ? WHERE id = ? AND tenant_id = ? AND viewer_id IS NULL')
          .bind(viewerId, etape, maintenant, id, tenantId),
      ]
    : [
        db
          .prepare('INSERT INTO contact (id, tenant_id, nom, prenom, email, etape, viewer_id, cree_le, maj_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, tenantId, p.nom, p.prenom, p.email, etape, viewerId, maintenant, maintenant),
      ];
  if (typeClient) {
    requetes.push(
      db.prepare('DELETE FROM contact_type WHERE tenant_id = ? AND contact_id = ? AND type IN (?, ?)').bind(tenantId, id, typeClient, typeParcours ?? typeClient),
      db.prepare('INSERT INTO contact_type (tenant_id, contact_id, type) VALUES (?, ?, ?)').bind(tenantId, id, typeClient),
    );
  }
  return requetes;
}

/** La fiche de relation d'un client, s'il en a une. */
export async function contactDuViewer(db: Base, tenantId: string, viewerId: string): Promise<string | null> {
  const r = await db.prepare('SELECT id FROM contact WHERE tenant_id = ? AND viewer_id = ?').bind(tenantId, viewerId).first<{ id: string }>();
  return r?.id ?? null;
}
