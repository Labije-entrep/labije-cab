// Les thèmes d'un cabinet. Liste fermée : le cabinet choisit un NOM, jamais une valeur de couleur. Chaque nom correspond
// à un bloc :root[data-cabinet-theme="<nom>"] de src/styles/app.css, dont le contraste a été mesuré (chantier/ETAT.md).
// Fichier pur, sans import : le serveur (layouts, écran des réglages) et le test de contraste s'y réfèrent.

export interface Theme {
  id: string;
  libelle: string;
  description: string;
  /**
   * Les trois couleurs du thème sur lesquelles un accent personnalisé doit rester lisible (--fond, --marine, --texte de app.css, recopiées ici
   * pour que le serveur calcule le contraste ; tests/personnalisation.test.ts vérifie qu'elles n'ont pas dérivé de app.css).
   */
  fond: string;
  marine: string;
  texte: string;
  /** --accent de app.css : pour les pages servies sans feuille de style (document introuvable). */
  accent: string;
  /** Un thème sombre éclaircit l'accent pour ses survols, un thème clair l'assombrit. */
  sombre: boolean;
}

export const THEMES: Theme[] = [
  { id: 'clair', libelle: 'Clair', description: 'Fond ivoire, bleu canard et touche d’ambre : lumineux et lisible.', fond: '#faf7f0', marine: '#f0ebdf', texte: '#16263a', accent: '#1f5c63', sombre: false },
  { id: 'maison', libelle: 'Maison', description: 'Sombre, marine profond et laiton.', fond: '#070a10', marine: '#0d1829', texte: '#e6e1d6', accent: '#b99455', sombre: true },
];

export const THEME_DEFAUT = 'clair';

/** Un thème connu, ou le thème par défaut : une valeur inconnue en base (un ancien thème retiré) ne casse jamais une page. */
export const themeValide = (v: unknown): string => THEMES.find((t) => t.id === v)?.id ?? THEME_DEFAUT;
