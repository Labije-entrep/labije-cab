// Les courriels qu'un client reçoit : au nom de son cabinet (et de son conseiller), jamais d'un éditeur qu'il ne connaît pas. Fonctions pures.

export interface Courriel {
  sujet: string;
  texte: string;
}

const uneLigne = (s: string): string => s.replace(/\s+/g, ' ').trim();
const signature = (cabinet: string, conseiller?: string | null): string => [conseiller ? uneLigne(conseiller) : null, cabinet].filter(Boolean).join('\n');

/** Le premier accès : qui écrit, pourquoi, et quoi faire si le lien a expiré. `conseiller` : la personne du cabinet qui envoie. */
export function courrielInvitation(o: { cabinet: string; nom: string; lien: string; conseiller?: string | null }): Courriel {
  const cabinet = uneLigne(o.cabinet);
  return {
    sujet: `${cabinet} : votre espace client est ouvert`,
    texte: `Bonjour ${uneLigne(o.nom)},

${cabinet} met à votre disposition un espace client personnel, pour suivre votre patrimoine et retrouver vos rapports.

Voici votre lien de première connexion, valable 15 minutes et utilisable une seule fois :

${o.lien}

Aucun mot de passe n'est nécessaire. Si le lien a expiré, demandez-en un nouveau ici : ${new URL('/connexion', o.lien).href}

Une question sur ce message ? Contactez votre conseiller avant d'ouvrir le lien.

${signature(cabinet, o.conseiller)}`,
  };
}

/** Le lien demandé depuis la page de connexion. */
export function courrielConnexion(o: { cabinet: string; lien: string }): Courriel {
  const cabinet = uneLigne(o.cabinet);
  return {
    sujet: `${cabinet} : votre lien de connexion`,
    texte: `Bonjour,

Vous avez demandé à vous connecter à votre espace chez ${cabinet}. Ouvrez ce lien, valable 15 minutes et utilisable une seule fois :

${o.lien}

Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.

${cabinet}`,
  };
}

/** L'annonce d'un rapport trimestriel publié. Aucun lien de connexion à usage unique ici : il serait expiré à la lecture. */
export function courrielRapport(o: { cabinet: string; nom: string; trimestre: string; connexion: string; conseiller?: string | null }): Courriel {
  const cabinet = uneLigne(o.cabinet);
  return {
    sujet: `${cabinet} : votre rapport du ${o.trimestre}`,
    texte: `Bonjour ${uneLigne(o.nom)},

Votre rapport du ${o.trimestre} est disponible dans votre espace client.

Pour le lire, connectez-vous ici : ${o.connexion}

Aucun mot de passe n'est nécessaire : un lien de connexion vous est envoyé par e-mail.

${signature(cabinet, o.conseiller)}`,
  };
}

/**
 * L'accusé de réception d'un message envoyé par le site. Il part vers une adresse saisie par un inconnu : il ne reprend AUCUN
 * texte du formulaire (ni nom, ni objet, ni message), pour que le site ne serve jamais à faire écrire n'importe quoi à n'importe qui.
 */
export function courrielAccuse(o: { cabinet: string; langue: 'fr' | 'en'; delai?: string | null; conseiller?: string | null }): Courriel {
  const cabinet = uneLigne(o.cabinet);
  const delai = o.delai ? uneLigne(o.delai) : '';
  return o.langue === 'en'
    ? {
        sujet: `${cabinet}: we have received your message`,
        texte: `Hello,

We have received the message sent to us from our website. We will reply ${delai || 'as soon as possible'}.

If you did not send it, you can ignore this e-mail.

${signature(cabinet, o.conseiller)}`,
      }
    : {
        sujet: `${cabinet} : votre message est bien arrivé`,
        texte: `Bonjour,

Nous avons bien reçu le message qui nous a été envoyé depuis notre site. Nous vous répondons ${delai || 'dès que possible'}.

Si vous n'êtes pas à l'origine de ce message, ignorez cet e-mail.

${signature(cabinet, o.conseiller)}`,
      };
}
