import type { APIRoute } from 'astro';

export const prerender = false;

/** Les clients qui demandent /favicon.ico sans lire la page reçoivent l'icône du cabinet. */
export const GET: APIRoute = (ctx) => ctx.redirect('/icone-cabinet.svg', 302);
