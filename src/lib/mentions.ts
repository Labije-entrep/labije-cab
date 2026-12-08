// La page des mentions assemble les réglages (intitulés fixes) et les sections libres du cabinet. Une section libre qui porte
// le même intitulé qu'un réglage le complète au lieu de répéter le titre ; aucun texte saisi n'est perdu.

import { chaine, paragraphes, type Contenu } from './site';

export interface Rubrique {
  titre: string;
  paragraphes: string[];
}

const cle = (t: string): string => {
  const k = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  return k === 'hebergement' ? 'hebergeur' : k === 'hosting' ? 'hosting provider' : k;
};

export function fusionnerMentions(reglages: { titre: string; valeur: string }[], libres: Contenu[]): { champs: Rubrique[]; sections: Rubrique[] } {
  const champs = reglages.map((r) => ({ titre: r.titre, paragraphes: paragraphes(r.valeur) }));
  const parCle = new Map(champs.map((c) => [cle(c.titre), c]));
  const sections: Rubrique[] = [];
  for (const s of libres) {
    const titre = chaine(s.titre);
    const texte = paragraphes(chaine(s.texte));
    const deja = titre ? parCle.get(cle(titre)) : undefined;
    if (deja) deja.paragraphes.push(...texte.filter((p) => !deja.paragraphes.includes(p)));
    else if (titre || texte.length) sections.push({ titre, paragraphes: texte });
  }
  return { champs, sections };
}
