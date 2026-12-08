// La date du jour, en France : un cabinet qui saisit à 0 h 30 n'est pas « dans le futur » parce que le serveur est en UTC.
// Fichier pur : le serveur et les scripts du navigateur le partagent.

const PARIS = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });

/** AAAA-MM-JJ, à Paris. */
export const aujourdhuiParis = (maintenant: Date = new Date()): string => PARIS.format(maintenant);

/** Une date ISO postérieure à aujourd'hui : refusée partout où l'on note un fait accompli (arrêté, échange, ouverture). */
export const estFutur = (iso: string, maintenant: Date = new Date()): boolean => iso > aujourdhuiParis(maintenant);
