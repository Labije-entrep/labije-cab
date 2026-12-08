import type { APIRoute } from 'astro';
import { clePhoto, corpsTropGros, deposer, lireDepot, supprimer } from '../../../lib/fichiers';
import { envDe } from '../../../lib/mail';
import { garde } from '../../../lib/passerelle';
import { GESTION_ECRIT } from '../../../lib/roles';
import { clePhotoReglage, EMPLACEMENTS, reglagesVitrine, type Emplacement } from '../../../lib/vitrine';

export const prerender = false;

/** Dépose (champ `fichier`) ou retire (`action=retirer`) une photo du site : portrait, bureau ou ville. */
export const POST: APIRoute = async (ctx) => {
  const g = garde(ctx, GESTION_ECRIT);
  if (g instanceof Response) return g;
  const retour = (q: string) => ctx.redirect(`/gestionnaire/contenus/vous?photo=${q}`, 303);
  if (corpsTropGros(ctx.request, 'photo')) return retour('trop_gros');

  const f = await ctx.request.formData();
  const e = String(f.get('emplacement') ?? '') as Emplacement;
  if (!EMPLACEMENTS.includes(e)) return retour('absent');
  const env = envDe(ctx.locals);
  const ancien = (await reglagesVitrine(g.db, g.tenant.id))[clePhotoReglage(e)];

  if (f.get('action') === 'retirer') {
    await g.db.prepare('DELETE FROM reglage WHERE tenant_id = ? AND cle = ?').bind(g.tenant.id, clePhotoReglage(e)).run();
    await supprimer(env.FICHIERS, g.tenant.id, ancien);
    return retour('retiree');
  }
  const depot = await lireDepot(f.get('fichier'), 'photo');
  if (typeof depot === 'string') return retour(depot);
  const cle = clePhoto(g.tenant.id, e, depot.type);
  await deposer(env.FICHIERS, cle, depot);
  await g.db
    .prepare('INSERT INTO reglage (tenant_id, cle, valeur) VALUES (?, ?, ?) ON CONFLICT (tenant_id, cle) DO UPDATE SET valeur = excluded.valeur')
    .bind(g.tenant.id, clePhotoReglage(e), cle)
    .run();
  await supprimer(env.FICHIERS, g.tenant.id, ancien);
  return retour('ok');
};
