import type { APIRoute } from 'astro';
import { servir } from '../../../lib/fichiers';
import { envDe } from '../../../lib/mail';
import { aLeRole, GESTION_LIT } from '../../../lib/roles';

export const prerender = false;

/** Télécharge un document de la bibliothèque interne : réservé au personnel du cabinet. Tout le reste : 404. */
export const GET: APIRoute = async (ctx) => {
  const { utilisateur, tenant } = ctx.locals;
  const introuvable = () => new Response('Introuvable.', { status: 404 });
  if (!utilisateur || !tenant || utilisateur.tenant_id !== tenant.id || !aLeRole(utilisateur.role, GESTION_LIT)) return introuvable();
  const env = envDe(ctx.locals);
  const d = await env.DB.prepare('SELECT titre, cle_fichier FROM document_interne WHERE id = ? AND tenant_id = ?')
    .bind((ctx.params.id ?? '').slice(0, 64), tenant.id)
    .first<{ titre: string; cle_fichier: string | null }>();
  if (!d?.cle_fichier) return introuvable();
  return servir(env.FICHIERS, tenant.id, d.cle_fichier, { cache: 'private, no-store', telechargement: { nom: d.titre } });
};
