import type { APIRoute } from 'astro';
import { servir } from '../../lib/fichiers';
import { envDe } from '../../lib/mail';
import { clePhotoReglage, EMPLACEMENTS, reglagesVitrine, type Emplacement } from '../../lib/vitrine';

export const prerender = false;

/**
 * Les photos que le cabinet montre sur son site et à ses clients. Sans session, comme le logo : le locataire vient de l'hôte de la
 * requête, l'emplacement d'une liste fermée, et la clé lue est celle de CE locataire.
 */
export const GET: APIRoute = async (ctx) => {
  const tenant = ctx.locals.tenant;
  const e = ctx.params.emplacement as Emplacement;
  const env = envDe(ctx.locals);
  if (!tenant || !EMPLACEMENTS.includes(e) || !env.FICHIERS) return new Response('Introuvable.', { status: 404 });
  const cle = (await reglagesVitrine(env.DB, tenant.id))[clePhotoReglage(e)] ?? null;
  return servir(env.FICHIERS, tenant.id, cle, { cache: 'public, max-age=3600' });
};
