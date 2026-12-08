// Le PDF du rapport trimestriel (A4), avec pdf-lib. Déterministe : mêmes données, même document. Polices standard du format PDF
// (Times et Helvetica), qui couvrent le français et le symbole euro sans rien embarquer ; un caractère hors de leur jeu est simplifié.

import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { dateCourte, dateLongue, euros, points, pourcent } from './format';
import { contraste, normaliserHex } from './personnalisation';
import type { DonneesRapport } from './rapport';

export interface Logo {
  type: 'image/png' | 'image/jpeg';
  octets: Uint8Array;
}
export interface OptionsPdf {
  /** Couleur du cabinet (#rrggbb) ; ignorée si elle ne se lit pas sur du papier blanc. */
  accent: string | null;
  logo: Logo | null;
  /** Filigrane « Brouillon » : la relecture ne doit pas pouvoir passer pour le document remis. */
  brouillon: boolean;
}

const L = 595.28;
const H = 841.89;
const M = 48;
const LARGEUR = L - 2 * M;
const PIED = 40;

const ACCENT_DEFAUT = '#1f5c63';
const hex = (h: string): RGB => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const ENCRE = hex('#16263a');
const GRIS = hex('#5a6675');
const FILET = hex('#d9d4c7');
const HAUSSE = hex('#2b7048');
const BAISSE = hex('#a23b30');

// Les caractères que WinAnsi sait écrire, en plus de Latin-1.
const WIN_ANSI = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const REMPLACE: Record<string, string> = { ' ': ' ', '−': '-', 'ᵉ': 'e', ' ': ' ', '→': '>', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'ı': 'i', '\t': ' ' };

/** Un texte que les polices standard savent écrire. */
export function ecrivable(s: string): string {
  let r = '';
  for (const c of s) {
    const code = c.codePointAt(0)!;
    if (REMPLACE[c] !== undefined) r += REMPLACE[c];
    else if ((code >= 32 && code < 127) || (code >= 160 && code <= 255) || WIN_ANSI.has(c)) r += c;
    else {
      const sans = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
      r += /^[ -~]+$/.test(sans) ? sans : '?';
    }
  }
  return r;
}

const signe = (bp: number) => (bp > 0 ? `+${pourcent(bp)}` : pourcent(bp));
const signeEuros = (c: number) => (c > 0 ? `+${euros(c)}` : euros(c));

interface Colonne {
  titre: string;
  largeur: number;
  droite?: boolean;
}

export async function rendrePdf(d: DonneesRapport, o: OptionsPdf): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const titre = `${d.cabinet} - Rapport du ${d.libelle} - ${d.client}`;
  doc.setTitle(ecrivable(titre));
  doc.setAuthor(ecrivable(d.cabinet));
  doc.setCreator('Labije Cab');
  doc.setProducer('Labije Cab');
  const date = new Date(`${d.fin}T12:00:00Z`);
  doc.setCreationDate(date);
  doc.setModificationDate(date);

  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const gras = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const choisi = normaliserHex(o.accent);
  const accent = hex(choisi && contraste(choisi, '#ffffff') >= 4.5 ? choisi : ACCENT_DEFAUT);

  let page: PDFPage = doc.addPage([L, H]);
  let y = H - M;

  // Sur certains lecteurs (Aperçu, iPhone) le « € » de substitution d'Helvetica déborde de sa chasse et chevauche la ponctuation qui
  // le suit : chaque « € » en Helvetica reçoit un peu d'air, compté aussi dans les largeurs.
  const air = (taille: number, police: PDFFont) => (police === serif ? 0 : taille * 0.18);
  const largeurDe = (t: string, taille: number, police: PDFFont) => {
    const e = ecrivable(t);
    return police.widthOfTextAtSize(e, taille) + (e.split('€').length - 1) * air(taille, police);
  };
  const ecrire = (texte: string, x: number, taille: number, police: PDFFont = sans, couleur: RGB = ENCRE, yy = y) => {
    const morceaux = ecrivable(texte).split('€');
    let xx = x;
    morceaux.forEach((m, i) => {
      const t = i < morceaux.length - 1 ? `${m}€` : m;
      if (!t) return;
      page.drawText(t, { x: xx, y: yy, size: taille, font: police, color: couleur });
      xx += police.widthOfTextAtSize(t, taille) + air(taille, police);
    });
  };
  /** Un texte sur une seule ligne : raccourci s'il dépasse la largeur. */
  const borne = (t: string, taille: number, police: PDFFont, largeur: number) => {
    if (largeurDe(t, taille, police) <= largeur) return t;
    let n = t.length - 1;
    while (n > 1 && largeurDe(`${t.slice(0, n)}…`, taille, police) > largeur) n--;
    return `${t.slice(0, n).trimEnd()}…`;
  };
  const aDroite = (texte: string, droite: number, taille: number, police: PDFFont = sans, couleur: RGB = ENCRE) =>
    ecrire(texte, droite - largeurDe(texte, taille, police), taille, police, couleur);
  const trait = (yy: number, couleur: RGB = FILET, x1 = M, x2 = L - M, epaisseur = 0.7) =>
    page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: epaisseur, color: couleur });
  /** Assure `h` points libres, sinon change de page. */
  const place = (h: number) => {
    if (y - h < M + PIED) {
      page = doc.addPage([L, H]);
      y = H - M;
    }
  };

  /** Coupe un paragraphe à la largeur donnée ; un mot trop long est coupé. */
  const couper = (texte: string, taille: number, police: PDFFont, largeur: number): string[] => {
    const lignes: string[] = [];
    for (const para of texte.split('\n')) {
      let ligne = '';
      // « 15 000 € » ou « mot : » ne se coupent pas en fin de ligne, même tapés avec des espaces ordinaires.
      const lie = ecrivable(para).replace(/(\d) (?=\d{3}(?!\d))/g, '$1\u00a0').replace(/ (?=[€%:;!?»])/g, '\u00a0').replace(/« /g, '«\u00a0');
      for (let mot of lie.split(' ')) {
        while (largeurDe(mot, taille, police) > largeur) {
          let n = mot.length - 1;
          while (n > 1 && largeurDe(mot.slice(0, n), taille, police) > largeur) n--;
          if (ligne) lignes.push(ligne);
          lignes.push(mot.slice(0, n));
          ligne = '';
          mot = mot.slice(n);
        }
        const essai = ligne ? `${ligne} ${mot}` : mot;
        if (largeurDe(essai, taille, police) > largeur) {
          lignes.push(ligne);
          ligne = mot;
        } else ligne = essai;
      }
      lignes.push(ligne);
    }
    return lignes;
  };
  const paragraphe = (texte: string, taille = 10, couleur: RGB = ENCRE, interligne = 1.45) => {
    for (const l of couper(texte, taille, sans, LARGEUR)) {
      place(taille * interligne);
      y -= taille * interligne;
      if (l) ecrire(l, M, taille, sans, couleur);
    }
  };
  const section = (nom: string, hauteurMini = 60) => {
    place(hauteurMini + 34);
    y -= 26;
    ecrire(nom, M, 14, serif, accent);
    y -= 7;
    trait(y);
    y -= 4;
  };
  const tableau = (colonnes: Colonne[], lignes: { cellules: string[]; couleurs?: (RGB | undefined)[] }[]) => {
    const entete = () => {
      y -= 14;
      let x = M;
      for (const c of colonnes) {
        if (c.droite) aDroite(c.titre, x + c.largeur, 8, gras, GRIS);
        else ecrire(c.titre, x, 8, gras, GRIS);
        x += c.largeur;
      }
      y -= 5;
      trait(y);
    };
    place(40);
    entete();
    for (const l of lignes) {
      // Toute colonne de texte va à la ligne dans sa largeur ; les montants restent d'un seul tenant, alignés à droite.
      const cellules = colonnes.map((c, i) => (c.droite ? [l.cellules[i]] : couper(l.cellules[i], 9.5, sans, c.largeur - 8)));
      const suite = (Math.max(...cellules.map((x) => x.length)) - 1) * 12;
      if (y - 14 - suite < M + PIED) {
        page = doc.addPage([L, H]);
        y = H - M;
        entete();
      }
      y -= 14;
      let x = M;
      colonnes.forEach((c, i) => {
        const couleur = l.couleurs?.[i] ?? ENCRE;
        if (c.droite) aDroite(cellules[i][0], x + c.largeur, 9.5, sans, couleur);
        else cellules[i].forEach((t, k) => ecrire(t, x, 9.5, sans, couleur, y - k * 12));
        x += c.largeur;
      });
      y -= suite + 5;
      trait(y);
    }
  };

  // ------------------------------------------------ en-tête
  let logoLargeur = 0;
  if (o.logo) {
    try {
      const image = o.logo.type === 'image/png' ? await doc.embedPng(o.logo.octets) : await doc.embedJpg(o.logo.octets);
      const echelle = Math.min(40 / image.height, 150 / image.width);
      logoLargeur = image.width * echelle + 12;
      page.drawImage(image, { x: M, y: y - 34, width: image.width * echelle, height: image.height * echelle });
    } catch {
      logoLargeur = 0; // une image illisible n'empêche pas le rapport
    }
  }
  y -= 22;
  ecrire(borne(d.cabinet, 18, serif, LARGEUR - logoLargeur), M + logoLargeur, 18, serif, accent);
  y -= 22;
  trait(y, accent, M, L - M, 1.5);
  y -= 38;
  ecrire(`Rapport du ${d.libelle}`, M, 24, serif);
  y -= 20;
  ecrire(borne([d.client, d.mandat ? `mandat ${d.mandat}` : null].filter(Boolean).join(' · '), 11, sans, LARGEUR), M, 11, sans);
  y -= 15;
  ecrire(
    d.arreteLe ? `Du ${dateLongue(d.debut)} au ${dateLongue(d.fin)} · valeurs arrêtées au ${dateLongue(d.arreteLe)}` : `Du ${dateLongue(d.debut)} au ${dateLongue(d.fin)}`,
    M, 10, sans, GRIS,
  );
  y -= 13;
  ecrire(`Établi le ${dateLongue(d.etabliLe)}`, M, 9, sans, GRIS);

  // ------------------------------------------------ en un coup d'œil
  const chiffres: { nom: string; valeur: string; sous?: string; couleur?: RGB }[] = [];
  if (d.valeurCents !== null) chiffres.push({ nom: 'Valeur du patrimoine', valeur: euros(d.valeurCents) });
  const perf = (nom: string, p: DonneesRapport['perf']['trimestre']) => {
    if (p.bp === null || !p.du) return;
    chiffres.push({ nom, valeur: signe(p.bp), sous: `depuis le ${dateCourte(p.du)}`, couleur: p.bp > 0 ? HAUSSE : p.bp < 0 ? BAISSE : ENCRE });
  };
  perf('Performance du trimestre', d.perf.trimestre);
  perf("Depuis le début de l'année", d.perf.annee);
  perf("Depuis l'origine", d.perf.origine);
  if (chiffres.length) {
    place(80);
    y -= 28;
    const larg = LARGEUR / chiffres.length;
    chiffres.forEach((c, i) => {
      const x = M + i * larg;
      ecrire(c.nom, x, 8, sans, GRIS, y);
      ecrire(c.valeur, x, 18, serif, c.couleur ?? ENCRE, y - 22);
      if (c.sous) ecrire(c.sous, x, 8, sans, GRIS, y - 36);
    });
    y -= 40;
    if (chiffres.length > 1) {
      y -= 6;
      paragraphe('Performances nettes des frais prélevés sur les avoirs, calculées entre arrêtés et corrigées des versements et retraits.', 8, GRIS);
    }
  }

  // ------------------------------------------------ le mot du conseiller
  if (d.commentaire.trim()) {
    section('Le mot de votre conseiller', 40);
    paragraphe(d.commentaire.trim(), 10.5);
  }

  // ------------------------------------------------ évolution
  const p = d.perf.trimestre;
  if (d.valeurCents !== null && (p.valeurDebutCents !== null || d.historique.length > 2)) {
    // Le titre, le tableau et la courbe restent ensemble sur la même page.
    section('Évolution', (p.valeurDebutCents !== null ? 100 : 0) + (d.historique.length > 2 ? 130 : 0));
    if (p.valeurDebutCents !== null && p.du && p.versementsCents !== null) {
      const effet = d.valeurCents - p.valeurDebutCents - p.versementsCents;
      tableau(
        [{ titre: 'SUR LE TRIMESTRE', largeur: LARGEUR - 130 }, { titre: 'MONTANT', largeur: 130, droite: true }],
        [
          { cellules: [`Valeur au ${dateCourte(p.du)}`, euros(p.valeurDebutCents)] },
          { cellules: ['Versements et retraits (net)', signeEuros(p.versementsCents)] },
          { cellules: ['Variation de valeur, hors versements et retraits', signeEuros(effet)] },
          { cellules: [`Valeur au ${dateCourte(d.arreteLe!)}`, euros(d.valeurCents)] },
        ],
      );
    }
    if (d.historique.length > 2) {
      const hauteur = 90;
      place(hauteur + 30);
      y -= 16;
      const valeurs = d.historique.map((x) => x.valeurCents);
      const min = Math.min(...valeurs);
      const max = Math.max(...valeurs);
      const t = d.historique.map((x) => Date.parse(`${x.date}T00:00:00Z`));
      const dt = t[t.length - 1] - t[0] || 1;
      const base = y - hauteur;
      const px = (i: number) => M + ((t[i] - t[0]) / dt) * LARGEUR;
      const py = (v: number) => base + 8 + ((v - min) / (max - min || 1)) * (hauteur - 20);
      trait(base);
      for (let i = 1; i < d.historique.length; i++) {
        page.drawLine({ start: { x: px(i - 1), y: py(valeurs[i - 1]) }, end: { x: px(i), y: py(valeurs[i]) }, thickness: 1.5, color: accent });
      }
      y = base - 12;
      ecrire(`${dateCourte(d.historique[0].date)} : ${euros(valeurs[0])}`, M, 8, sans, GRIS);
      aDroite(`${dateCourte(d.historique[d.historique.length - 1].date)} : ${euros(valeurs[valeurs.length - 1])}`, L - M, 8, sans, GRIS);
    }
  }

  // ------------------------------------------------ répartition
  if (d.portefeuilles.length) {
    // Le tableau d'un portefeuille ne se coupe pas entre deux pages, tant qu'il tient sur une.
    const hauteurDe = (pf: DonneesRapport['portefeuilles'][number]) => Math.min(400, 40 + 19 * pf.classes.length);
    section('Répartition et allocation cible', hauteurDe(d.portefeuilles[0]));
    for (const pf of d.portefeuilles) {
      place(hauteurDe(pf));
      y -= 18;
      ecrire(d.plusieursPortefeuilles ? `${pf.libelle} · au ${dateCourte(pf.arreteLe)}` : `Au ${dateCourte(pf.arreteLe)}`, M, 10, gras);
      const avecCible = pf.classes.some((c) => c.cibleBp !== null);
      const colonnes: Colonne[] = avecCible
        ? [{ titre: 'CLASSE', largeur: LARGEUR - 300 }, { titre: 'MONTANT', largeur: 100, droite: true }, { titre: 'PART', largeur: 66, droite: true }, { titre: 'CIBLE', largeur: 66, droite: true }, { titre: 'ÉCART', largeur: 68, droite: true }]
        : [{ titre: 'CLASSE', largeur: LARGEUR - 166 }, { titre: 'MONTANT', largeur: 100, droite: true }, { titre: 'PART', largeur: 66, droite: true }];
      tableau(
        colonnes,
        pf.classes.map((c) => ({
          cellules: [c.nom, euros(c.montantCents), pourcent(c.partBp), ...(avecCible ? [c.cibleBp === null ? '-' : pourcent(c.cibleBp), c.ecartBp === null ? '-' : points(c.ecartBp)] : [])],
        })),
      );
    }
    // Les parts sont celles des lignes détaillées : si elles ne font pas le patrimoine, le rapport le dit.
    const detaille = d.portefeuilles.reduce((s, pf) => s + pf.classes.reduce((t, c) => t + c.montantCents, 0), 0);
    if (d.valeurCents !== null && detaille !== d.valeurCents) {
      y -= 4;
      paragraphe(`Détail par classe d'actifs : ${euros(detaille)}, pour un patrimoine de ${euros(d.valeurCents)} au ${dateCourte(d.arreteLe!)}.`, 9, GRIS);
    }
    if (d.regle) {
      y -= 4;
      paragraphe(`Règle de rééquilibrage convenue : ${d.regle}`, 9, GRIS);
    }
    if (d.regle || d.portefeuilles.some((pf) => pf.classes.some((c) => c.cibleBp !== null))) {
      y -= 2;
      paragraphe(`Cible et règle de rééquilibrage en vigueur le ${dateCourte(d.etabliLe)}, jour d'établissement du rapport.`, 8, GRIS);
    }
  }

  // ------------------------------------------------ opérations
  if (d.realises.length) {
    section('Ce qui a été fait ce trimestre', 50);
    tableau(
      [{ titre: 'DATE', largeur: 70 }, { titre: 'OPÉRATION', largeur: LARGEUR - 170 }, { titre: 'MONTANT', largeur: 100, droite: true }],
      d.realises.map((m) => ({ cellules: [dateCourte(m.date), m.libelle, m.montantCents === null ? '-' : euros(m.montantCents)] })),
    );
  }
  if (d.enCours.length || d.prochainPoint) {
    section('Ce qui est prévu', 40);
    paragraphe(`À la date d'établissement du rapport (${dateCourte(d.etabliLe)}).`, 8, GRIS);
    if (d.enCours.length) {
      tableau(
        [{ titre: 'OPÉRATION', largeur: LARGEUR - 240 }, { titre: 'AVANCEMENT', largeur: 140 }, { titre: 'MONTANT', largeur: 100, droite: true }],
        d.enCours.map((m) => ({ cellules: [m.libelle, m.statut, m.montantCents === null ? '-' : euros(m.montantCents)] })),
      );
    }
    if (d.prochainPoint) {
      y -= 6;
      paragraphe(`Prochain rendez-vous : ${dateLongue(d.prochainPoint)}.`);
    }
  }

  // ------------------------------------------------ honoraires et liquidités
  if (d.honoraires.length || d.honorairesAnneeCents > 0) {
    section('Honoraires prélevés', 40);
    if (d.honoraires.length) {
      tableau(
        [{ titre: 'DATE', largeur: 70 }, { titre: 'LIBELLÉ', largeur: LARGEUR - 170 }, { titre: 'MONTANT', largeur: 100, droite: true }],
        d.honoraires.map((h) => ({ cellules: [dateCourte(h.date), h.libelle ?? 'Honoraires de conseil', euros(h.montantCents)] })),
      );
    }
    y -= 6;
    const trimestre = d.honoraires.reduce((s, h) => s + h.montantCents, 0);
    paragraphe(`Total du trimestre : ${euros(trimestre)}. Depuis le 1er janvier : ${euros(d.honorairesAnneeCents)}. Ces montants sont déjà déduits des valeurs et des performances.`, 9, GRIS);
  }
  if (d.liquiditesCents !== null) {
    section('Liquidités disponibles', 40);
    paragraphe(euros(d.liquiditesCents), 12);
    paragraphe(`À la date d'établissement du rapport (${dateCourte(d.etabliLe)}).`, 8, GRIS);
  }

  // ------------------------------------------------ contact et mentions
  const c = d.conseiller;
  if (c.nom || c.telephone || c.email) {
    section('Votre conseiller', 56); // avec la mention qui suit : jamais une ligne seule sur une page
    paragraphe([c.nom, c.telephone, c.email].filter(Boolean).join(' · '));
  }
  y -= 14;
  place(30);
  paragraphe(
    'Les valorisations présentées sont indicatives et ne se substituent pas aux relevés officiels des établissements. Les performances passées ne préjugent pas des performances futures.',
    8, GRIS,
  );

  // ------------------------------------------------ pied de chaque page
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    page = pg;
    trait(M + 20);
    const n = `Page ${i + 1} sur ${pages.length}`;
    ecrire(borne(`${d.cabinet} · Document confidentiel destiné à ${d.client}`, 8, sans, LARGEUR - largeurDe(n, 8, sans) - 16), M, 8, sans, GRIS, M + 8);
    ecrire(n, L - M - largeurDe(n, 8, sans), 8, sans, GRIS, M + 8);
    if (o.brouillon) pg.drawText('BROUILLON', { x: 110, y: 250, size: 90, font: gras, color: BAISSE, opacity: 0.12, rotate: degrees(45) });
  });

  return doc.save();
}
