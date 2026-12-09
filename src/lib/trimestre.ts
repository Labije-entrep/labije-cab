// Rapport trimestriel : le trimestre qu'un document couvre, au format « AAAA-Tn » (2026-T3). Fonctions pures.

const FORME = /^(\d{4})-T([1-4])$/;
const ORDINAUX = ['1er', '2ᵉ', '3ᵉ', '4ᵉ'];

/** La clé « AAAA-Tn », ou null si l'année (2000 à 2100) ou le trimestre (1 à 4) ne conviennent pas. */
export function cleTrimestre(annee: unknown, trimestre: unknown): string | null {
  const a = Number(annee);
  const t = Number(trimestre);
  if (!Number.isInteger(a) || a < 2000 || a > 2100 || !Number.isInteger(t) || t < 1 || t > 4) return null;
  return `${a}-T${t}`;
}

export function lireTrimestre(cle: string | null | undefined): { annee: number; trimestre: number } | null {
  const m = FORME.exec(cle ?? '');
  return m ? { annee: Number(m[1]), trimestre: Number(m[2]) } : null;
}

/** « 2026-T3 » -> « 3ᵉ trimestre 2026 ». Une valeur illisible est rendue telle quelle. */
export function libelleTrimestre(cle: string): string {
  const l = lireTrimestre(cle);
  return l ? `${ORDINAUX[l.trimestre - 1]} trimestre ${l.annee}` : cle;
}

/** Le dernier jour du trimestre : « 2026-T3 » -> « 2026-09-30 ». Sert de date au document, donc au tri. */
export function finTrimestre(cle: string): string | null {
  const l = lireTrimestre(cle);
  if (!l) return null;
  const mois = l.trimestre * 3;
  const jour = new Date(Date.UTC(l.annee, mois, 0)).getUTCDate();
  return `${l.annee}-${String(mois).padStart(2, '0')}-${String(jour).padStart(2, '0')}`;
}

/** Le trimestre de cette date (UTC). */
export function trimestreDe(date: Date): string {
  return `${date.getUTCFullYear()}-T${Math.floor(date.getUTCMonth() / 3) + 1}`;
}

/** Le dernier trimestre terminé à cette date : c'est celui dont on dépose le rapport. */
export function dernierTrimestreClos(date: Date): string {
  return trimestresProposes(date, 2)[1];
}

/** Les trimestres proposés au dépôt : celui de `date` et les `n - 1` précédents, du plus récent au plus ancien. */
export function trimestresProposes(date: Date, n = 12): string[] {
  const sortie: string[] = [];
  let annee = date.getUTCFullYear();
  let t = Math.floor(date.getUTCMonth() / 3) + 1;
  for (let i = 0; i < n; i++) {
    sortie.push(`${annee}-T${t}`);
    t -= 1;
    if (t === 0) {
      t = 4;
      annee -= 1;
    }
  }
  return sortie;
}

/**
 * Ce que le client attend : le rapport du dernier trimestre clos s'il était déjà suivi à sa fin et que rien n'est publié
 * (« en préparation ») ; sinon le prochain, après la fin du trimestre en cours.
 */
export function attenteRapport(date: Date, premierPoint: string | null, publies: (string | null)[]): { enPreparation: string | null; apres: string } {
  const clos = dernierTrimestreClos(date);
  const suivi = premierPoint !== null && premierPoint.slice(0, 10) <= finTrimestre(clos)!;
  return { enPreparation: suivi && !publies.includes(clos) ? clos : null, apres: finTrimestre(trimestreDe(date))! };
}

/** Le premier jour du trimestre : « 2026-T3 » -> « 2026-07-01 ». */
export function debutTrimestre(cle: string): string | null {
  const l = lireTrimestre(cle);
  return l ? `${l.annee}-${String(l.trimestre * 3 - 2).padStart(2, '0')}-01` : null;
}
