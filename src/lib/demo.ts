// Mode démo : des boutons qui ouvrent directement une session sur le cabinet de démonstration, pour un essai sans courriel ni cookie à poser.
//
// Trois verrous, tous nécessaires :
//   1. la variable DEMO_LOGIN vaut « 1 » (posée à la main au lancement d'un essai : jamais dans wrangler.toml, ni en recette, ni en production) ;
//   2. le cabinet de l'hôte est le cabinet de démonstration (DEMO_TENANT) ;
//   3. le profil demandé fait partie de la liste ci-dessous, et son compte appartient à ce cabinet (vérifié par l'appelant).
// Hors de ces conditions, les routes répondent 404 comme une page qui n'existe pas.

export const DEMO_TENANT = 'tnt_demo';

export interface ProfilDemo {
  cle: string;
  utilisateur: string;
  libelle: string;
  description: string;
}

export const PROFILS_DEMO: ProfilDemo[] = [
  {
    cle: 'cabinet',
    utilisateur: 'usr_gestionnaire',
    libelle: 'Le cabinet',
    description: 'L’espace du gestionnaire : clients, suivi, notes, réglages du site.',
  },
  {
    cle: 'client',
    utilisateur: 'usr_claire',
    libelle: 'Un client du cabinet',
    description: 'Ce que voit un client : tableau de bord, patrimoine, rapports.',
  },
];

/** Le mode démo est-il ouvert pour ce cabinet ? */
export function demoOuverte(env: { DEMO_LOGIN?: string }, tenantId: string | null | undefined): boolean {
  return env.DEMO_LOGIN === '1' && tenantId === DEMO_TENANT;
}

/**
 * Le code d'accès saisi convient-il ? Sans DEMO_CODE (essai en local), aucun code n'est demandé. Sur une démo en ligne, dont l'adresse est
 * publique en permanence, DEMO_CODE est un secret du Worker. Espaces et casse sont ignorés : le testeur le recopie à la main.
 */
export function codeDemoValide(env: { DEMO_CODE?: string }, saisi: unknown): boolean {
  const attendu = normaliser(env.DEMO_CODE);
  return attendu === '' || normaliser(saisi) === attendu;
}

const normaliser = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, '').toLowerCase() : '');

/** L'identifiant d'utilisateur du profil demandé, ou null s'il n'existe pas ou si le mode est fermé. */
export function utilisateurDemo(env: { DEMO_LOGIN?: string }, tenantId: string | null | undefined, cle: string): string | null {
  if (!demoOuverte(env, tenantId)) return null;
  return PROFILS_DEMO.find((p) => p.cle === cle)?.utilisateur ?? null;
}
