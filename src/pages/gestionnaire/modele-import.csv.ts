import type { APIRoute } from 'astro';
import { COLONNE_PORTEFEUILLE, COLONNES_IMPORT } from '../../lib/gestion';

export const prerender = false;

/** Le fichier modèle de l'import : les colonnes attendues et deux lignes d'exemple à remplacer (adresse fictive : aucun client ne la porte). */
export const GET: APIRoute = () => {
  const lignes = [
    [...COLONNES_IMPORT, COLONNE_PORTEFEUILLE],
    ['client@exemple.fr', 'PEA', 'Actions Europe', 'Actions', '25000,00', '1200,00', '0,40', '31/10/2026', ''],
    ['client@exemple.fr', 'Assurance-vie', 'Fonds en euros', 'Fonds en euros', '80000,00', '', '0,60', '31/10/2026', ''],
  ];
  // La marque d'ordre des octets fait lire les accents correctement par un tableur.
  return new Response(`\ufeff${lignes.map((l) => l.join(';')).join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="modele-import.csv"',
      'Cache-Control': 'private, no-store',
    },
  });
};
