import type { APIRoute } from 'astro';
import { appartient } from '../../../lib/cloisonnement';
import { cleDocument, corpsTropGros, deposer, lireDepot, supprimer } from '../../../lib/fichiers';
import { garde, introuvable } from '../../../lib/passerelle';
import { GESTION_ECRIT } from '../../../lib/roles';
import { envDe } from '../../../lib/mail';
import { cleTrimestre, finTrimestre, lireTrimestre } from '../../../lib/trimestre';
import { CATEGORIE_TRIMESTRIEL, prevenirClient, requeteRemise, titreRapport } from '../../../lib/rapport';
import { viewerDuTenant } from '../../../lib/gestion';
import { origineDeLEspace } from '../../../lib/adresses';

export const prerender = false;


/**
 * Dépôt du rapport trimestriel d'un viewer du cabinet (adresse : ?viewer_id= ; formulaire multipart : periode (« AAAA-Tn »), fichier).
 * Un seul rapport par viewer et par trimestre : un nouveau dépôt remplace l'ancien (ligne et objet). Le rapport vaut pour tout le
 * dossier ; sa date est le dernier jour du trimestre. PDF seulement, 10 Mo au plus, type vérifié sur le contenu.
 * Le dépôt entre au journal des remises ; `prevenir=1` annonce le rapport au client par e-mail.
 */
export const POST: APIRoute = async (ctx) => {
  const g = garde(ctx, GESTION_ECRIT);
  if (g instanceof Response) return g;

  const viewerId = (ctx.url.searchParams.get('viewer_id') ?? '').slice(0, 64);
  if (!viewerId || !(await appartient(g.db, g.tenant.id, 'viewer', viewerId))) return introuvable();
  const retour = (q: string) => ctx.redirect(`/gestionnaire/viewers/${encodeURIComponent(viewerId)}?onglet=rapports&${q}`, 303);
  if (corpsTropGros(ctx.request, 'pdf')) return retour('erreur=trop_gros');
  const f = await ctx.request.formData();

  const lu = lireTrimestre(String(f.get('periode') ?? ''));
  const trimestre = lu ? cleTrimestre(lu.annee, lu.trimestre) : null;
  const date = trimestre ? finTrimestre(trimestre) : null;
  if (!trimestre || !date) return retour('erreur=trimestre');

  const depot = await lireDepot(f.get('fichier'), 'pdf');
  if (typeof depot === 'string') return retour(`erreur=${depot}`);

  const env = envDe(ctx.locals);
  const anciens = (
    await g.db
      .prepare('SELECT id, cle_fichier FROM document WHERE viewer_id = ? AND trimestre = ?')
      .bind(viewerId, trimestre)
      .all<{ id: string; cle_fichier: string | null }>()
  ).results;

  const viewer = await viewerDuTenant(g.db, g.tenant.id, viewerId);
  if (!viewer) return introuvable();
  const cle = cleDocument(g.tenant.id, depot.type);
  const documentId = crypto.randomUUID();
  const remiseId = crypto.randomUUID();
  const maintenant = new Date().toISOString();
  await deposer(env.FICHIERS, cle, depot);
  try {
    await g.db.batch([
      g.db
        .prepare(
          'INSERT INTO document (id, viewer_id, titre, categorie, date, cle_fichier, envoye_le, portefeuille_id, trimestre) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)',
        )
        .bind(documentId, viewerId, titreRapport(trimestre), CATEGORIE_TRIMESTRIEL, date, cle, maintenant, trimestre),
      requeteRemise(g.db, {
        id: remiseId, viewer_id: viewerId, document_id: documentId, titre: titreRapport(trimestre), trimestre, origine: 'depot',
        publie_le: maintenant, publie_par: g.utilisateur.id, destinataire: viewer.email,
      }),
    ]);
  } catch (e) {
    await supprimer(env.FICHIERS, g.tenant.id, cle); // pas d'objet orphelin
    throw e;
  }
  // Le nouveau est en place : on retire l'ancien du même trimestre.
  for (const a of anciens) {
    await g.db.prepare('DELETE FROM document WHERE id = ? AND viewer_id = ?').bind(a.id, viewerId).run();
    await supprimer(env.FICHIERS, g.tenant.id, a.cle_fichier);
  }
  let courriel = '';
  if (f.get('prevenir') === '1') {
    const envoye = await prevenirClient(ctx.locals, `${origineDeLEspace(g.tenant, ctx.url)}/connexion`, g.tenant, viewer, { id: remiseId, trimestre });
    courriel = envoye ? '&courriel=envoye' : '&courriel=echec';
  }
  return retour(`${anciens.length > 0 ? 'ok=trimestre_remplace' : 'ok=trimestre'}${courriel}`);
};
