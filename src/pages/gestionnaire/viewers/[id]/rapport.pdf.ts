import type { APIRoute } from 'astro';
import { garde, introuvable } from '../../../../lib/passerelle';
import { viewerDuTenant } from '../../../../lib/gestion';
import { envDe } from '../../../../lib/mail';
import { servirPdf } from '../../../../lib/fichiers';
import { brouillonRapport, logoPour, pdfDe, preparerRapport } from '../../../../lib/rapport';
import { GESTION_LIT } from '../../../../lib/roles';

export const prerender = false;

/** La relecture : le PDF tel qu'il serait publié maintenant, marqué « Brouillon ». Personnel du cabinet seulement. */
export const GET: APIRoute = async (ctx) => {
  const g = garde(ctx, GESTION_LIT);
  if (g instanceof Response) return g;
  const viewer = await viewerDuTenant(g.db, g.tenant.id, ctx.params.id ?? '');
  if (!viewer) return introuvable();
  const trimestre = ctx.url.searchParams.get('periode') ?? '';
  const prep = await preparerRapport(g.db, g.tenant, viewer, trimestre, await brouillonRapport(g.db, viewer.id, trimestre));
  if (!prep) return introuvable();
  const logo = await logoPour(g.db, envDe(ctx.locals).FICHIERS, g.tenant.id);
  return servirPdf(await pdfDe(prep.donnees, g.tenant, logo, true), `Brouillon ${trimestre} ${viewer.nom}`);
};
