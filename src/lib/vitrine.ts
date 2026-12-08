// La personne et les lieux qu'un cabinet montre : nom, fonction, présentation, photos, lien de rendez-vous, mention des risques.
// Tout est saisi par le cabinet (Mon site, « Vous et vos photos ») et rangé dans `reglage` ; rien n'est inventé : un champ vide
// n'affiche rien. Les photos sont dans R2, sous le préfixe du locataire, servies par /photo-cabinet/<emplacement>.

import type { Base } from './db';
import { cleDuTenant } from './fichiers';
import type { Lg } from './publang';

export const EMPLACEMENTS = ['portrait', 'bureau', 'ville'] as const;
export type Emplacement = (typeof EMPLACEMENTS)[number];

export const PHOTOS: Record<Emplacement, { libelle: string; aide: string }> = {
  portrait: { libelle: 'Votre portrait', aide: 'Sur l’accueil, la page Parcours et dans l’espace de vos clients. De préférence vertical.' },
  bureau: { libelle: 'Votre bureau', aide: 'En tête de l’accueil, et comme image quand on partage le lien de votre site. De préférence horizontal.' },
  ville: { libelle: 'Votre ville ou votre quartier', aide: 'Sur la page Contact. De préférence horizontal.' },
};

export const clePhotoReglage = (e: Emplacement): string => `photo_${e}`;

export interface ChampVitrine {
  cle: string;
  libelle: string;
  max: number;
  long?: boolean;
  aide?: string;
}

export const CHAMPS_VITRINE: ChampVitrine[] = [
  { cle: 'conseiller_nom', libelle: 'Prénom et nom', max: 120, aide: 'La personne que vos prospects et clients rencontrent. Vide : aucun bloc de présentation sur le site.' },
  { cle: 'conseiller_fonction', libelle: 'Fonction', max: 120, aide: 'Par exemple « Fondatrice » ou « Associé ».' },
  { cle: 'conseiller_presentation', libelle: 'Présentation en quelques lignes', max: 800, long: true, aide: 'Cinq lignes suffisent : votre parcours et ce que vous faites pour vos clients.' },
  { cle: 'conseiller_fonction_en', libelle: 'Fonction, version anglaise', max: 120 },
  { cle: 'conseiller_presentation_en', libelle: 'Présentation, version anglaise', max: 800, long: true },
  { cle: 'lien_rdv', libelle: 'Lien de prise de rendez-vous en ligne', max: 300, aide: 'Facultatif : l’adresse de votre agenda en ligne (elle commence par https://). Un bouton apparaît sur la page Contact.' },
  { cle: 'mention_risques', libelle: 'Mention des risques ajoutée sous chaque note', max: 800, long: true, aide: 'Vide : la mention proposée par défaut est affichée.' },
  { cle: 'mention_risques_en', libelle: 'Mention des risques, version anglaise', max: 800, long: true },
];

export const MENTION_RISQUES: Record<Lg, string> = {
  fr: 'Les investissements présentent un risque de perte en capital. Les performances passées ne préjugent pas des performances futures. Cette note est un commentaire général et ne constitue pas un conseil personnalisé.',
  en: 'Investments carry a risk of capital loss. Past performance is no guide to future performance. This note is general commentary and is not personal advice.',
};

export interface Vitrine {
  nom: string | null;
  fonction: string | null;
  presentation: string | null;
  lienRdv: string | null;
  mentionRisques: string;
  photos: Partial<Record<Emplacement, string>>;
}

export async function reglagesVitrine(db: Base, tenantId: string): Promise<Record<string, string>> {
  const cles = [...CHAMPS_VITRINE.map((c) => c.cle), ...EMPLACEMENTS.map(clePhotoReglage)];
  const { results } = await db
    .prepare(`SELECT cle, valeur FROM reglage WHERE tenant_id = ? AND cle IN (${cles.map(() => '?').join(', ')})`)
    .bind(tenantId, ...cles)
    .all<{ cle: string; valeur: string }>();
  return Object.fromEntries(results.map((r) => [r.cle, r.valeur]));
}

/** Ce que les pages affichent, dans la langue demandée. Sous /en, aucun texte français ne sort : seuls les champs anglais valent. */
export async function vitrineDe(db: Base, tenantId: string | undefined, langue: Lg = 'fr'): Promise<Vitrine> {
  const vide: Vitrine = { nom: null, fonction: null, presentation: null, lienRdv: null, mentionRisques: MENTION_RISQUES[langue], photos: {} };
  if (!tenantId) return vide;
  const lu = await reglagesVitrine(db, tenantId);
  const dans = (cle: string) => lu[langue === 'en' ? `${cle}_en` : cle]?.trim() || null;
  const photos: Vitrine['photos'] = {};
  for (const e of EMPLACEMENTS) {
    const cle = lu[clePhotoReglage(e)];
    if (cle && cleDuTenant(cle, tenantId)) photos[e] = `/photo-cabinet/${e}?v=${encodeURIComponent(cle.split('/').pop() ?? '')}`;
  }
  return {
    nom: lu.conseiller_nom?.trim() || null,
    fonction: dans('conseiller_fonction'),
    presentation: dans('conseiller_presentation'),
    lienRdv: lu.lien_rdv?.startsWith('https://') ? lu.lien_rdv : null,
    mentionRisques: dans('mention_risques') ?? MENTION_RISQUES[langue],
    photos,
  };
}

/** Enregistre les champs présents dans le formulaire ; un champ vidé est retiré. Refus : rien n'est écrit. */
export async function enregistrerVitrine(db: Base, tenantId: string, f: FormData): Promise<Record<string, string>> {
  const erreurs: Record<string, string> = {};
  const saisis: [string, string][] = [];
  for (const c of CHAMPS_VITRINE) {
    if (!f.has(c.cle)) continue;
    const v = String(f.get(c.cle) ?? '').replace(/\r\n?/g, '\n').trim();
    if (v.length > c.max) erreurs[c.cle] = `${c.max} caractères au plus.`;
    else if (c.cle === 'lien_rdv' && v && !/^https:\/\/[^\s"<>]+$/.test(v)) erreurs[c.cle] = 'Une adresse complète qui commence par https://.';
    else saisis.push([c.cle, v]);
  }
  if (Object.keys(erreurs).length) return erreurs;
  if (saisis.length) {
    await db.batch(
      saisis.map(([cle, v]) =>
        db.prepare('INSERT INTO reglage (tenant_id, cle, valeur) VALUES (?, ?, ?) ON CONFLICT (tenant_id, cle) DO UPDATE SET valeur = excluded.valeur').bind(tenantId, cle, v),
      ),
    );
  }
  return {};
}
