// Calculs de l'espace viewer. Déterministe, entiers pour l'argent (centimes) et les parts
// (centièmes de point). Seules les coordonnées du graphique sont décimales.

import type { Base, Cible, Enveloppe, Ligne, Point, Portefeuille } from './db';
import { dateLongue, euros, moisAn, pourcent } from './format';

/** Une ligne par page vue, jamais purgée. */
export async function journaliser(db: Base, viewerId: string, chemin: string): Promise<void> {
  await db
    .prepare('INSERT INTO consultation (id, viewer_id, vue_le, page) VALUES (?, ?, ?, ?)')
    .bind(crypto.randomUUID(), viewerId, new Date().toISOString(), chemin)
    .run();
}

/** Valeur signée : "+1 200 €", "−300 €", "0,00 €". */
export function signe(cents: number): string {
  return cents > 0 ? `+${euros(cents)}` : euros(cents);
}
export function signeBp(bp: number): string {
  return bp > 0 ? `+${pourcent(bp)}` : pourcent(bp);
}
export function teinte(n: number | null): string {
  if (n === null || n === 0) return '';
  return n > 0 ? 'pos' : 'neg';
}

/** "2026-11-15T09:30:00Z" -> "15 novembre 2026 à 09h30" ; sans heure : la date seule. */
export function arrete(iso: string): string {
  return iso.length > 10 ? `${dateLongue(iso)} à ${iso.slice(11, 16).replace(':', 'h')}` : dateLongue(iso);
}

export function plusRecent(valeurs: string[]): string | null {
  return valeurs.length ? valeurs.reduce((a, b) => (a > b ? a : b)) : null;
}

/** La plus ancienne des dates : seule date d'arrêté honnête d'un ensemble de valorisations. */
export function plusAncien(valeurs: string[]): string | null {
  return valeurs.length ? valeurs.reduce((a, b) => (a < b ? a : b)) : null;
}

export function partBp(montant: number, total: number): number {
  return total > 0 ? Math.round((montant * 10000) / total) : 0;
}

// ---------- Choix du portefeuille ----------

export interface Choix {
  /** Portefeuille choisi ; null = « Tout ». */
  portefeuille: Portefeuille | null;
  /** Plusieurs portefeuilles et aucun choisi : chiffres consolidés, cibles non comparées. */
  consolide: boolean;
  /** Le sélecteur ne s'affiche que s'il y a de quoi choisir. */
  selecteur: boolean;
}

/**
 * Le choix vient du paramètre `p` de l'adresse, jamais d'un état en mémoire. Un identifiant
 * qui n'est pas l'un des portefeuilles du viewer vaut « Tout » ; avec un seul portefeuille,
 * le paramètre est sans effet.
 */
export function choixPortefeuille(portefeuilles: Portefeuille[], param: string | null): Choix {
  if (portefeuilles.length <= 1) return { portefeuille: null, consolide: false, selecteur: false };
  const choisi = portefeuilles.find((p) => p.id === param) ?? null;
  return { portefeuille: choisi, consolide: choisi === null, selecteur: true };
}

/**
 * Courbe unique de plusieurs portefeuilles : à chaque date de l'union des dates, valeurs et
 * versements cumulés sont additionnés. Un portefeuille sans point à une date compte pour sa
 * dernière valeur connue (valeur et versements reportés), et pour zéro avant son premier point.
 * On additionne des montants, jamais des performances : l'enchaînement se fait ensuite sur
 * ces totaux, avec performanceEnchainee.
 */
export function pointsConsolides(points: Point[]): Point[] {
  const parPf = new Map<string, Point[]>();
  for (const p of points) {
    const l = parPf.get(p.portefeuille_id);
    if (l) l.push(p); else parPf.set(p.portefeuille_id, [p]);
  }
  if (parPf.size <= 1) return points;
  const listes = [...parPf.values()].map((l) => [...l].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)));
  const dates = [...new Set(points.map((p) => p.date))].sort();
  const curseur = listes.map(() => -1);
  return dates.map((date) => {
    let valeur = 0;
    let verse = 0;
    listes.forEach((l, k) => {
      while (curseur[k] + 1 < l.length && l[curseur[k] + 1].date <= date) curseur[k]++;
      if (curseur[k] >= 0) {
        valeur += l[curseur[k]].valeur_cents;
        verse += l[curseur[k]].versements_cumules_cents;
      }
    });
    return { id: `tout:${date}`, portefeuille_id: 'tout', date, valeur_cents: valeur, versements_cumules_cents: verse };
  });
}

// ---------- Chiffres clés ----------

export interface Indicateurs {
  totalCents: number;
  /** Performance de l'année civile, pondérée par le temps (centièmes de point). */
  perfBp: number | null;
  /** Performance depuis le premier point, même méthode. */
  perfOrigineBp: number | null;
  annee: string | null;
  pvCents: number;
  /** Au moins une ligne porte une plus-value : sinon elle n'est pas « nulle », elle n'est pas connue. */
  pvConnue: boolean;
  versementsCents: number | null;
}

/**
 * Enchaînement des rendements mensuels entre points[depuis] et points[jusqua] :
 * r = (valeur − valeur précédente − flux) / valeur précédente, flux = variation des
 * versements cumulés. Un mois dont la valeur précédente est nulle est ignoré.
 * Renvoie des centièmes de point, ou null s'il n'y a aucun mois calculable.
 */
export function performanceEnchainee(points: Point[], depuis: number, jusqua: number): number | null {
  let produit = 1;
  let mois = 0;
  for (let i = depuis + 1; i <= jusqua; i++) {
    const avant = points[i - 1].valeur_cents;
    if (avant === 0) continue;
    const flux = points[i].versements_cumules_cents - points[i - 1].versements_cumules_cents;
    produit *= 1 + (points[i].valeur_cents - avant - flux) / avant;
    mois++;
  }
  return mois === 0 ? null : Math.round((produit - 1) * 10000);
}

export function indicateurs(points: Point[], enveloppes: Enveloppe[], lignes: Ligne[]): Indicateurs {
  const dernier = points.length ? points[points.length - 1] : null;
  const totalEnv = enveloppes.reduce((s, e) => s + e.valorisation_cents, 0);
  const totalCents = enveloppes.length ? totalEnv : (dernier?.valeur_cents ?? 0);
  const pvCents = lignes.reduce((s, l) => s + (l.pv_cents ?? 0), 0);

  let perfBp: number | null = null;
  let perfOrigineBp: number | null = null;
  let versementsCents: number | null = null;
  let annee: string | null = null;
  if (dernier) {
    annee = dernier.date.slice(0, 4);
    const debut = `${annee}-01-01`;
    const fin = points.length - 1;
    // Base de l'année : dernier point avant le 1er janvier ; à défaut, le tout premier point.
    let base = 0;
    points.forEach((p, i) => { if (p.date < debut) base = i; });
    if (base < fin) {
      versementsCents = dernier.versements_cumules_cents - points[base].versements_cumules_cents;
      perfBp = performanceEnchainee(points, base, fin);
    }
    perfOrigineBp = performanceEnchainee(points, 0, fin);
  }
  return { totalCents, perfBp, perfOrigineBp, annee, pvCents, pvConnue: lignes.some((l) => l.pv_cents !== null), versementsCents };
}

// ---------- Performance par période ----------

export interface Periode {
  /** Centièmes de point, ou null s'il n'y a pas deux arrêtés pour la calculer. */
  bp: number | null;
  /** Date de l'arrêté qui sert de base, et de celui qui clôt la période. */
  du: string | null;
  au: string | null;
  /** Versements nets de la période (variation du cumul), ou null. */
  versementsCents: number | null;
  /** Valeur à l'arrêté de base, ou null. */
  valeurDebutCents: number | null;
}

const VIDE: Periode = { bp: null, du: null, au: null, versementsCents: null, valeurDebutCents: null };

/**
 * La période qui commence le `debut` et finit au dernier arrêté jusqu'au `fin`. La base est le dernier arrêté AVANT `debut` ;
 * à défaut (le suivi a commencé dans la période), le tout premier. Même enchaînement que partout : performanceEnchainee.
 */
export function periode(points: Point[], debut: string, fin: string): Periode {
  let dernier = -1;
  let base = 0;
  points.forEach((p, i) => {
    if (p.date <= fin) dernier = i;
    if (p.date < debut) base = i;
  });
  if (dernier <= base) return VIDE;
  return {
    bp: performanceEnchainee(points, base, dernier),
    du: points[base].date,
    au: points[dernier].date,
    versementsCents: points[dernier].versements_cumules_cents - points[base].versements_cumules_cents,
    valeurDebutCents: points[base].valeur_cents,
  };
}

export interface Performances {
  trimestre: Periode;
  annee: Periode;
  origine: Periode;
}

/** Trimestre, année civile et depuis l'origine, arrêtés au `fin`. `debutTrimestre` : premier jour du trimestre de `fin`. */
export function performances(points: Point[], debutTrimestre: string, fin: string): Performances {
  return {
    trimestre: periode(points, debutTrimestre, fin),
    annee: periode(points, `${fin.slice(0, 4)}-01-01`, fin),
    origine: periode(points, '0000-01-01', fin),
  };
}

// ---------- Répartition ----------

export interface Classe {
  classe: string;
  montant: number;
  partBp: number;
  cibleBp: number | null;
  ecartBp: number | null;
  couleur: string;
}

// Couleurs de série : des jetons (app.css), donc elles suivent le thème du cabinet. Aucune couleur littérale ici.
const COULEURS = ['var(--serie-1)', 'var(--serie-2)', 'var(--serie-3)', 'var(--serie-4)', 'var(--serie-5)', 'var(--serie-6)', 'var(--serie-7)', 'var(--serie-8)'];

export function repartition(lignes: Ligne[], cibles: Cible[]): Classe[] {
  const total = lignes.reduce((s, l) => s + l.valorisation_cents, 0);
  const montants = new Map<string, number>();
  for (const l of lignes) montants.set(l.classe, (montants.get(l.classe) ?? 0) + l.valorisation_cents);

  // Ordre : celui des cibles, puis les classes détenues sans cible, par montant décroissant.
  const ordre = cibles.map((c) => c.classe);
  const autres = [...montants.keys()].filter((c) => !ordre.includes(c));
  autres.sort((a, b) => (montants.get(b) ?? 0) - (montants.get(a) ?? 0));

  return [...ordre, ...autres].map((classe, i) => {
    const montant = montants.get(classe) ?? 0;
    const part = partBp(montant, total);
    const cible = cibles.find((c) => c.classe === classe)?.cible_bp ?? null;
    return {
      classe,
      montant,
      partBp: part,
      cibleBp: cible,
      ecartBp: cible === null ? null : part - cible,
      couleur: COULEURS[i % COULEURS.length],
    };
  });
}

// ---------- Courbe ----------

// Nombre de jours depuis une origine fixe (algorithme civil), sans objet Date.
function jours(iso: string): number {
  const [a, m, j] = iso.slice(0, 10).split('-').map(Number);
  const y = m <= 2 ? a - 1 : a;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + j - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
}

/** Un pas de grille « rond » (en centimes) : environ quatre intervalles sur l'étendue donnée. */
function pasPropre(etendueCents: number): number {
  const brut = Math.max(etendueCents, 400) / 4;
  const p = 10 ** Math.floor(Math.log10(brut));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= brut) return Math.ceil(k * p);
  return Math.ceil(10 * p);
}

/** Un montant d'axe, court : « 1,25 M€ », « 950 k€ », « 500 € ». */
export function eurosCourt(cents: number): string {
  const e = Math.round(cents / 100);
  const court = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');
  if (Math.abs(e) >= 1_000_000) return `${court(e / 1_000_000)}\u00a0M€`;
  if (Math.abs(e) >= 1000) return `${court(e / 1000)}\u00a0k€`;
  return `${e}\u00a0€`;
}

export interface Serie {
  nom: string;
  couleur: string;
  tirets: boolean;
  d: string;
  valeur: string;
}
export interface Courbe {
  largeur: number;
  hauteur: number;
  gauche: number;
  droite: number;
  bas: number;
  /** Vrai si l'axe vertical ne part pas de zéro : l'écran le dit. */
  tronquee: boolean;
  grille: { y: number; libelle: string }[];
  reperes: { x: number; libelle: string; ancre: 'start' | 'middle' | 'end' }[];
  series: Serie[];
}

const N = (x: number) => x.toFixed(2);

/** Les fins de trimestre comprises entre deux dates ISO, libellées « T3 2026 ». */
function finsDeTrimestre(de: string, a: string): { date: string; libelle: string }[] {
  const sortie: { date: string; libelle: string }[] = [];
  for (let an = Number(de.slice(0, 4)); an <= Number(a.slice(0, 4)); an++) {
    ['03-31', '06-30', '09-30', '12-31'].forEach((jm, i) => {
      const date = `${an}-${jm}`;
      if (date >= de && date <= a) sortie.push({ date, libelle: `T${i + 1} ${an}` });
    });
  }
  return sortie;
}

/**
 * La courbe, dessinée à la taille où elle sera vue : « etroite » pour un téléphone (sans défilement), « large » sinon. L'axe vertical
 * est ajusté aux valeurs ; les dates sont des fins de trimestre, jamais plus qu'il n'en tient.
 */
export function courbe(points: Point[], format: 'large' | 'etroite' = 'large'): Courbe | null {
  if (points.length < 2) return null;
  const etroite = format === 'etroite';
  const W = etroite ? 340 : 720;
  const H = etroite ? 220 : 300;
  const G = etroite ? 52 : 64;
  const D = 8;
  const T = 12;
  const B = 28;
  const pw = W - G - D;
  const ph = H - T - B;
  const premier = points[0].date;
  const dernier = points[points.length - 1].date;
  const j0 = jours(premier);
  const j1 = jours(dernier);
  if (j1 <= j0) return null;

  const montants = points.flatMap((p) => [p.valeur_cents, p.versements_cumules_cents]);
  const min = Math.min(...montants);
  const max = Math.max(...montants);
  const pas = pasPropre(max - min || max);
  let bas = Math.floor(min / pas) * pas;
  const haut = Math.max(Math.ceil(max / pas) * pas, bas + pas);
  // Près de zéro, on part de zéro : tronquer n'apporterait rien.
  if (bas > 0 && bas < haut / 4) bas = 0;

  const x = (iso: string) => G + ((jours(iso) - j0) / (j1 - j0)) * pw;
  const y = (cents: number) => T + ph - ((cents - bas) / (haut - bas)) * ph;

  const grille: { y: number; libelle: string }[] = [];
  for (let v = bas; v <= haut; v += pas) grille.push({ y: y(v), libelle: eurosCourt(v) });

  const maxReperes = etroite ? 3 : 6;
  let marques = finsDeTrimestre(premier, dernier);
  if (marques.length === 0) marques = [{ date: premier, libelle: moisAn(premier) }, { date: dernier, libelle: moisAn(dernier) }];
  const saut = Math.ceil(marques.length / maxReperes);
  const gardees = marques.filter((_, i) => (marques.length - 1 - i) % saut === 0);
  const reperes = gardees.map((m) => {
    const px = x(m.date);
    return { x: px, libelle: m.libelle, ancre: (px < G + 24 ? 'start' : px > W - 40 ? 'end' : 'middle') as 'start' | 'middle' | 'end' };
  });

  const fin = points[points.length - 1];
  const defs = [
    { nom: 'Valorisation', couleur: 'var(--courbe-valeur)', tirets: false, val: (p: Point) => p.valeur_cents },
    { nom: 'Versements cumulés', couleur: 'var(--courbe-versements)', tirets: true, val: (p: Point) => p.versements_cumules_cents },
  ];
  const series: Serie[] = defs.map((s) => ({
    nom: s.nom,
    couleur: s.couleur,
    tirets: s.tirets,
    d: points.map((p, i) => `${i === 0 ? 'M' : 'L'}${N(x(p.date))} ${N(y(s.val(p)))}`).join(' '),
    valeur: euros(s.val(fin)),
  }));

  return { largeur: W, hauteur: H, gauche: G, droite: W - D, bas: T + ph, tronquee: bas > 0, grille, reperes, series };
}
