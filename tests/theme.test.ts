// Recette gérant, lot 2 : deux thèmes (clair par défaut), contrastes mesurés, apparence imposée par le cabinet, identité du cabinet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { baseNeuve } from './support/d1.ts';
import { creerCabinet, ouvrirSession } from './support/monde.ts';
import { envoyer, environnement, reseau } from './support/serveur.ts';
import { THEMES, THEME_DEFAUT, themeValide } from '../src/lib/themes';
import { contraste } from '../src/lib/personnalisation';
import { courrielConnexion, courrielInvitation } from '../src/lib/courriels';
import { insecable } from '../src/lib/format';

test('thèmes : clair par défaut, maison seule alternative ; un ancien thème retombe sur le clair', () => {
  assert.deepEqual(THEMES.map((t) => t.id), ['clair', 'maison']);
  assert.equal(THEME_DEFAUT, 'clair');
  for (const ancien of ['nuit', 'foret', 'pierre', '#ff0000', '', undefined, null]) assert.equal(themeValide(ancien), 'clair', String(ancien));
  assert.equal(themeValide('maison'), 'maison');
});

test('contrastes : texte à 4,5:1 au moins, graphiques à 3:1, dans les deux thèmes', () => {
  const css = readFileSync('src/styles/app.css', 'utf8');
  for (const t of THEMES) {
    const bloc = css.slice(css.indexOf(`:root[data-cabinet-theme="${t.id}"]`)).split('\n}')[0];
    const lire = (jeton: string) => new RegExp(`--${jeton}: (#[0-9a-f]{6});`).exec(bloc)![1];
    for (const jeton of ['texte', 'texte-2', 'accent', 'accent-clair', 'positif', 'alerte']) {
      for (const surface of [t.fond, t.marine]) assert.ok(contraste(lire(jeton), surface) >= 4.5, `${t.id} --${jeton} sur ${surface}`);
    }
    assert.ok(contraste(lire('sur-accent'), lire('accent')) >= 4.5, `${t.id} bouton plein`);
    assert.ok(contraste(lire('sur-appel'), lire('appel')) >= 4.5, `${t.id} bouton mis en avant`);
    for (const jeton of ['serie-1', 'serie-2', 'serie-3', 'serie-4', 'serie-5', 'serie-6', 'serie-7', 'serie-8', 'courbe-valeur', 'courbe-versements']) {
      assert.ok(contraste(lire(jeton), t.fond) >= 3, `${t.id} --${jeton}`);
    }
  }
  assert.match(css.split('\n}')[0], /--fond: #faf7f0;/, 'le repli (:root) vaut le thème clair');
});

test('espace client : plus de choix de thème, ni écran ni route', async () => {
  assert.equal(existsSync('src/pages/espace/theme.ts'), false);
  assert.doesNotMatch(readFileSync('src/layouts/Viewer.astro', 'utf8'), /espace\/theme|Apparence/);
  reseau.vider();
  const db = baseNeuve();
  const a = creerCabinet(db, 'A', { contrat: { module_pilotage: 1, module_site: 1 } });
  const r = await envoyer(environnement(db), { methode: 'POST', url: '/espace/theme', hote: a.hote, cookie: ouvrirSession(db, a.viewerCompte), formulaire: { theme: 'maison' } });
  assert.notEqual(r.statut, 303);
  assert.equal(db.compte('utilisateur', 'theme IS NOT NULL'), 0);
});

test('identité : les trois espaces portent le nom du cabinet, pas celui d’un écran générique', () => {
  const lire = (g: string) => readFileSync(`src/layouts/${g}.astro`, 'utf8');
  assert.match(lire('Viewer'), /<title>\{titre\} · \{cabinet\}<\/title>/);
  assert.match(lire('Viewer'), /class="esp-marque"/);
  assert.match(lire('Connexion'), /<title>\{titre\} · \{nom\}<\/title>/);
  assert.match(lire('Connexion'), /Retour au site/);
  assert.match(lire('Gestion'), /class="gest-cabinet"/);
  for (const g of ['Public', 'Viewer', 'Gestion']) assert.match(lire(g), /class="evitement" href="#contenu"/, g);
  assert.match(lire('Public'), /og:title/);
  assert.match(lire('Public'), /rel="icon"/);
});

test('courriels au client : au nom du cabinet et du conseiller, avec le contexte et le recours', () => {
  const i = courrielInvitation({ cabinet: 'Cabinet Exemple', nom: 'Une Cliente', lien: 'https://exemple.test/connexion/abc', conseiller: 'Un Conseiller' });
  assert.match(i.sujet, /^Cabinet Exemple : /);
  assert.match(i.texte, /Cabinet Exemple met à votre disposition/);
  assert.match(i.texte, /https:\/\/exemple\.test\/connexion\/abc/);
  assert.match(i.texte, /https:\/\/exemple\.test\/connexion\n/);
  assert.match(i.texte, /Un Conseiller\nCabinet Exemple$/);
  assert.doesNotMatch(i.sujet + i.texte, /Labije/);
  assert.doesNotMatch(courrielInvitation({ cabinet: 'X\r\nBcc: y@z.test', nom: 'N', lien: 'https://x.test/connexion/a' }).sujet, /[\r\n]/);
  const c = courrielConnexion({ cabinet: 'Cabinet Exemple', lien: 'https://exemple.test/connexion/abc' });
  assert.match(c.sujet, /^Cabinet Exemple : /);
  assert.match(c.texte, /Cabinet Exemple$/);
  assert.doesNotMatch(c.sujet + c.texte, /Labije/);
});

test('icône d’onglet : l’initiale du cabinet, sans session', async () => {
  const db = baseNeuve();
  const a = creerCabinet(db, 'A', { contrat: { module_pilotage: 1, module_site: 1 } });
  const r = await envoyer(environnement(db), { url: '/icone-cabinet.svg', hote: a.hote });
  assert.equal(r.statut, 200);
});

test('un numéro écrit par groupes ne se coupe pas', () => {
  assert.equal(insecable('ORIAS 00 000 000'), 'ORIAS 00 000 000');
  assert.equal(insecable('Depuis 2019 à 3 pas'), 'Depuis 2019 à 3 pas');
});
