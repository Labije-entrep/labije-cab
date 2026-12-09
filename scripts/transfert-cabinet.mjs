#!/usr/bin/env node
// Transfert des données d'un cabinet d'une base D1 à une autre : prépare un fichier SQL, ne l'applique JAMAIS.
//
//   node scripts/transfert-cabinet.mjs \
//     --source-base labije-cab-demo --source-flags "--remote -c wrangler.demo.toml" --source-cabinet tnt_demo \
//     --cible-base labije-cab       --cible-flags  "--remote -c wrangler.prod.toml" --cible-cabinet <identifiant du cabinet créé dans la console> \
//     --inclure crm,clients --sortie transfert.sql
//
// La source n'est lue que par des SELECT et des PRAGMA. La cible n'est lue que pour vérifier que le cabinet existe et qu'aucun
// identifiant n'entre en collision. Le fichier produit ne contient que des INSERT (la logique est dans src/lib/transfert.ts, testée).
// Node 22.18 ou plus récent (il lit directement le TypeScript).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { construireTransfert, DESCRIPTION_GROUPES, GROUPES, idsDuJeuDemo, TABLES } from '../src/lib/transfert.ts';

const AIDE = `Usage : node scripts/transfert-cabinet.mjs [options]

  --source-base <nom>        base D1 d'origine (ex. labije-cab-demo)
  --source-flags "<...>"     options wrangler pour la lire (ex. "--remote -c wrangler.demo.toml")
  --source-cabinet <id>      identifiant du cabinet d'origine (ex. tnt_demo)
  --cible-base <nom>         base D1 d'arrivée (ex. labije-cab)
  --cible-flags "<...>"      options wrangler pour la lire (ex. "--remote -c wrangler.prod.toml")
  --cible-cabinet <id>       identifiant du cabinet d'arrivée, créé d'abord dans la console /admin
  --inclure <groupes>        un ou plusieurs groupes, séparés par des virgules (obligatoire, rien n'est transféré par défaut)
  --garder-jeu-demo          garder aussi les fiches du jeu de démonstration (seeds/), écartées par défaut
  --sortie <fichier>         fichier SQL à écrire (défaut : transfert.sql)
  --seeds <dossier>          dossier des jeux de démonstration (défaut : seeds)

Groupes :
${GROUPES.map((g) => `  ${g.padEnd(8)} ${DESCRIPTION_GROUPES[g]}`).join('\n')}

Jamais transférés : comptes du cabinet (créés dans la console), sessions et liens de connexion, journaux, cours de marché,
contrat et facturation, thème et adresses du cabinet, fichiers du stockage et rapports générés (à régénérer ou redéposer).`;

const OPTIONS = ['--source-base', '--source-flags', '--source-cabinet', '--cible-base', '--cible-flags', '--cible-cabinet', '--inclure', '--sortie', '--seeds', '--garder-jeu-demo', '--aide'];

function lireArguments(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 1) {
    const cle = argv[i];
    if (cle === '--aide' || cle === '-h') { a.aide = true; continue; }
    if (cle === '--garder-jeu-demo') { a.garderJeuDemo = true; continue; }
    if (!cle.startsWith('--')) throw new Error(`Argument inattendu : ${cle}`);
    const val = argv[i + 1];
    // Une valeur peut commencer par « -- » (les options de wrangler) ; seule une autre option de ce script signale un oubli.
    if (val === undefined || OPTIONS.includes(val)) throw new Error(`Valeur manquante pour ${cle}`);
    a[cle.slice(2)] = val;
    i += 1;
  }
  return a;
}

/** Une série d'instructions envoyée à wrangler en un seul appel ; rend un tableau de lignes par instruction. */
function interroger(base, flags, instructions) {
  const sortie = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', base, ...flags.split(/\s+/).filter(Boolean), '--json', '--command', instructions.join('; ')],
    { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const debut = sortie.indexOf('[');
  if (debut < 0) throw new Error(`Réponse inattendue de wrangler : ${sortie.slice(0, 300)}`);
  const lots = JSON.parse(sortie.slice(debut));
  if (lots.length !== instructions.length) throw new Error(`wrangler a rendu ${lots.length} résultat(s) pour ${instructions.length} instruction(s).`);
  return lots.map((l) => l.results ?? []);
}

const guillemets = (v) => `'${String(v).replace(/'/g, "''")}'`;

function main() {
  const a = lireArguments(process.argv.slice(2));
  if (a.aide) { console.log(AIDE); return 0; }
  for (const cle of ['source-base', 'source-flags', 'source-cabinet', 'cible-base', 'cible-flags', 'cible-cabinet', 'inclure']) {
    if (!a[cle]) throw new Error(`Option obligatoire manquante : --${cle}\n\n${AIDE}`);
  }
  const groupes = a.inclure.split(',').map((g) => g.trim()).filter(Boolean);
  for (const g of groupes) if (!GROUPES.includes(g)) throw new Error(`Groupe inconnu : ${g} (groupes : ${GROUPES.join(', ')})`);
  if (a['source-base'] === a['cible-base'] && a['source-flags'] === a['cible-flags']) throw new Error('La source et la cible sont la même base.');

  const choisies = TABLES.filter((t) => groupes.includes(t.groupe)).map((t) => t.nom);
  const aLire = [...choisies, ...(choisies.includes('document') ? ['document_contenu'] : [])];

  // 1. La cible : le cabinet doit exister, et on relève ce qui s'y trouve déjà.
  console.log('Lecture de la cible…');
  const [tenant] = interroger(a['cible-base'], a['cible-flags'], [`SELECT id, nom FROM tenant WHERE id = ${guillemets(a['cible-cabinet'])}`]);
  if (tenant.length === 0) throw new Error(`Le cabinet ${a['cible-cabinet']} n'existe pas dans ${a['cible-base']} : le créer d'abord dans la console /admin.`);
  console.log(`  Cabinet d'arrivée : ${tenant[0].nom} (${tenant[0].id})`);

  // 2. La source : schéma et lignes de chaque table (lecture seule).
  console.log('Lecture de la source…');
  const demandes = [];
  for (const t of choisies) demandes.push(`PRAGMA table_info(${t})`, `PRAGMA foreign_key_list(${t})`);
  const reponses = interroger(a['source-base'], a['source-flags'], demandes);
  const schemas = new Map();
  choisies.forEach((t, i) => {
    schemas.set(t, {
      colonnes: reponses[2 * i].map((c) => ({ name: c.name, notnull: c.notnull === 1, pk: c.pk })),
      fks: reponses[2 * i + 1].map((f) => ({ from: f.from, table: f.table })),
    });
  });
  const requetes = aLire.map((t) => {
    if (t === 'document_contenu') return 'SELECT document_id FROM document_contenu';
    const aTenant = schemas.get(t).colonnes.some((c) => c.name === 'tenant_id');
    return `SELECT * FROM ${t}${aTenant ? ` WHERE tenant_id = ${guillemets(a['source-cabinet'])}` : ''}`;
  });
  const lues = interroger(a['source-base'], a['source-flags'], requetes);
  const lignes = new Map(aLire.map((t, i) => [t, lues[i]]));

  // 3. Les identifiants déjà présents dans la cible.
  const clesDe = (t) => schemas.get(t).colonnes.filter((c) => c.pk > 0).sort((x, y) => x.pk - y.pk).map((c) => c.name);
  const tablesAvecCle = choisies.filter((t) => clesDe(t).length > 0);
  const aTenant = (t) => schemas.get(t).colonnes.some((c) => c.name === 'tenant_id');
  const cabinet = guillemets(a['cible-cabinet']);
  const tablesDuCabinet = choisies.filter(aTenant);
  const dansCible = interroger(a['cible-base'], a['cible-flags'], [
    ...tablesAvecCle.map((t) => `SELECT ${clesDe(t).map((c) => `CAST(${c} AS TEXT)`).join(" || '|' || ")} AS cle FROM ${t}`),
    ...tablesDuCabinet.map((t) => `SELECT COUNT(*) AS n FROM ${t} WHERE tenant_id = ${cabinet}`),
    `SELECT lower(email) AS email FROM utilisateur WHERE tenant_id = ${cabinet}`,
  ]);
  const idsCible = Object.fromEntries(tablesAvecCle.map((t, i) => [t, new Set(dansCible[i].map((r) => String(r.cle)))]));
  const dejaDansCible = tablesDuCabinet.map((t, i) => [t, dansCible[tablesAvecCle.length + i][0].n]).filter(([, n]) => n > 0);
  const emailsCible = new Set(dansCible[tablesAvecCle.length + tablesDuCabinet.length].map((r) => String(r.email)));
  for (const [t, n] of dejaDansCible) {
    if (t === 'utilisateur' || t === 'reglage') continue; // le cabinet neuf a déjà son gérant et son thème
    console.log(`  ! La cible contient déjà ${n} ligne(s) dans ${t} pour ce cabinet : risque de doublons.`);
  }

  // 4. Le jeu de démonstration, à écarter.
  const dossierSeeds = a.seeds ?? 'seeds';
  const idsJeuDemo = a.garderJeuDemo
    ? new Set()
    : idsDuJeuDemo(readdirSync(dossierSeeds).filter((f) => f.endsWith('.sql')).map((f) => readFileSync(join(dossierSeeds, f), 'utf8')));

  const resultat = construireTransfert(
    { schema: (t) => schemas.get(t), lignes: (t) => lignes.get(t) ?? [] },
    { groupes, tenantSource: a['source-cabinet'], tenantCible: a['cible-cabinet'], idsJeuDemo, idsCible, emailsCible, date: new Date().toISOString().slice(0, 10) },
  );

  console.log('\nBilan par table (lues → transférées ; jeu de démo ; orphelines ; autres ; références vidées)');
  for (const [t, b] of Object.entries(resultat.bilan)) {
    if (b.lues === 0) continue;
    console.log(`  ${t.padEnd(20)} ${String(b.lues).padStart(5)} → ${String(b.transferees).padStart(5)}   démo ${b.jeuDemo}   orphelines ${b.orphelines}   autres ${b.autres}   vidées ${b.videes}`);
  }
  for (const m of resultat.avertissements) console.log(`  ! ${m}`);
  if (resultat.collisions.length > 0) {
    console.error('\nTransfert REFUSÉ, aucun fichier écrit :');
    for (const c of resultat.collisions) console.error(`  - ${c}`);
    return 2;
  }
  const sortie = a.sortie ?? 'transfert.sql';
  writeFileSync(sortie, resultat.sql, { mode: 0o600 });
  console.log(`\nFichier écrit : ${sortie} (données personnelles : ne pas le déposer dans le dépôt Git).`);
  console.log('Relisez-le, notez un point de restauration de la cible, puis appliquez-le :');
  console.log(`  npx wrangler d1 time-travel info ${a['cible-base']} ${a['cible-flags']}`);
  console.log(`  npx wrangler d1 execute ${a['cible-base']} ${a['cible-flags']} --file=${sortie}`);
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(`\nErreur : ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
