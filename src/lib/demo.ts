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

/** L'identifiant demandé par la fenêtre du navigateur ; le mot de passe est DEMO_CODE. */
export const DEMO_IDENTIFIANT = 'demo';

/**
 * Le verrou d'une démo en ligne : avec DEMO_LOGIN=1 ET DEMO_CODE, TOUTES les pages (site visiteur compris) exigent l'authentification HTTP
 * « Basic » (identifiant « demo », mot de passe = le code). Sans ces deux variables (production, recette, essai local), aucun effet.
 * `entete` est l'en-tête Authorization de la requête.
 */
export function accesDemoAutorise(env: { DEMO_LOGIN?: string; DEMO_CODE?: string }, entete: string | null): boolean {
  if (env.DEMO_LOGIN !== '1' || !env.DEMO_CODE) return true;
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(entete ?? '');
  if (!m) return false;
  let clair: string;
  try {
    clair = atob(m[1]);
  } catch {
    return false;
  }
  const i = clair.indexOf(':');
  return i >= 0 && clair.slice(0, i).trim().toLowerCase() === DEMO_IDENTIFIANT && codeDemoValide(env, clair.slice(i + 1));
}

/**
 * Le code d'accès saisi convient-il ? Espaces et casse sont ignorés : le testeur le recopie à la main. Sans DEMO_CODE, tout convient.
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
