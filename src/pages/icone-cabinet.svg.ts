import type { APIRoute } from 'astro';
import { evaluerAccent } from '../lib/personnalisation';
import { THEMES, themeValide } from '../lib/themes';

export const prerender = false;

/**
 * L'icône d'onglet d'un cabinet sans logo : son initiale, aux couleurs de son thème (ou de son accent). Publique, comme le logo.
 * Seule une lettre ou un chiffre du nom entre dans le SVG.
 */
export const GET: APIRoute = (ctx) => {
  const tenant = ctx.locals.tenant;
  if (!tenant) return new Response('Introuvable.', { status: 404 });
  const theme = THEMES.find((t) => t.id === themeValide(tenant.theme))!;
  const accent = tenant.personnalisation?.accent;
  const avecAccent = !!accent && evaluerAccent(accent, theme.id).ok;
  const fond = avecAccent ? accent : theme.sombre ? theme.marine : theme.texte;
  const lettre = avecAccent || !theme.sombre ? theme.fond : theme.texte;
  const initiale = (/[\p{L}\p{N}]/u.exec(tenant.nom)?.[0] ?? 'C').toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="${fond}"/><text x="16" y="23" font-family="Georgia, serif" font-size="20" fill="${lettre}" text-anchor="middle">${initiale}</text></svg>`;
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
};
