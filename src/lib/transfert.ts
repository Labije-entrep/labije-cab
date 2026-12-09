// Transfert des données d'un cabinet d'une base D1 à une autre (typiquement : de la démonstration du pilote à la production).
//
// Module PUR : il reçoit des lignes déjà lues et rend un fichier SQL. Il ne parle ni à Cloudflare ni au disque ; le script
// scripts/transfert-cabinet.mjs s'en charge. Le fichier SQL n'est jamais appliqué ici : c'est une personne qui le relit et l'applique.
//
// Principes :
//   - une liste FERMÉE de tables, rangées en groupes que l'on choisit (rien n'est transféré par défaut) ;
//   - jamais de sessions, de liens de connexion, de journaux, de cours de marché, de contrat ni de facturation ;
//   - les comptes du cabinet (associés, collaborateurs) ne se transfèrent pas : ils se créent dans la console. Seuls les clients (rôle « viewer ») le peuvent ;
//   - l'identifiant du cabinet est remplacé par celui de la cible ; les identifiants des lignes sont conservés (collision = refus, jamais d'écrasement) ;
//   - le jeu de démonstration (les fiches des fichiers seeds/) est écarté, ainsi que tout ce qui s'y rattache ;
//   - une référence vers une ligne non transférée est vidée si la colonne l'accepte, sinon la ligne est écartée (et ses enfants avec elle) ;
//   - rien n'est jamais mis à jour ni supprimé côté cible : uniquement des INSERT.

export type Valeur = string | number | null | number[];
export type Ligne = Record<string, Valeur>;

export type Groupe = 'crm' | 'clients' | 'contenu' | 'listes' | 'actus';
export const GROUPES: Groupe[] = ['crm', 'clients', 'contenu', 'listes', 'actus'];

export const DESCRIPTION_GROUPES: Record<Groupe, string> = {
  crm: 'Prospects, contacts, échanges, tâches et équipe (membres)',
  clients: 'Comptes clients, portefeuilles, enveloppes, lignes, historique de valeur, mouvements, honoraires, fiches, brouillons et journal des rapports',
  contenu: 'Textes du site (pages, mentions) et réglages du cabinet, sauf thème et adresses. Les textes d’exemple de la démonstration non réécrits partent aussi : à relire',
  listes: 'Listes de valeurs du cabinet (étapes, classes d’actifs, métiers…)',
  actus: 'Notes de marché et encart Actus (les exemples non réécrits de la démonstration partent aussi)',
};

interface DefTable {
  nom: string;
  groupe: Groupe;
  /** Colonne de rattachement au cabinet, quand la table en a une. Sans elle, la table se rattache par ses références. */
  tenant?: true;
  /** Contenu rédigé et modifié sur place (pages, notes) : un identifiant du jeu de démonstration n'y prouve rien, le texte a pu être réécrit. */
  contenuEdite?: true;
  /** Références « souples » (sans clé étrangère en base) : colonne, table visée. Vidées si la ligne visée n'est pas transférée. */
  souples?: [string, string][];
}

// L'ORDRE est celui des INSERT : un parent avant ses enfants. tests/transfert.test.ts le vérifie contre les clés étrangères réelles.
export const TABLES: DefTable[] = [
  { nom: 'membre', groupe: 'crm', tenant: true },
  { nom: 'utilisateur', groupe: 'clients', tenant: true },
  { nom: 'portefeuille', groupe: 'clients', tenant: true },
  { nom: 'contact', groupe: 'crm', tenant: true },
  { nom: 'contact_type', groupe: 'crm', tenant: true },
  { nom: 'echange', groupe: 'crm', tenant: true },
  { nom: 'sujet', groupe: 'crm', tenant: true },
  { nom: 'enveloppe', groupe: 'clients' },
  { nom: 'ligne', groupe: 'clients' },
  { nom: 'point', groupe: 'clients' },
  { nom: 'cible', groupe: 'clients' },
  { nom: 'mouvement', groupe: 'clients' },
  { nom: 'repartition_arretee', groupe: 'clients' },
  { nom: 'honoraire', groupe: 'clients' },
  { nom: 'fiche', groupe: 'clients' },
  { nom: 'document', groupe: 'clients' },
  { nom: 'rapport_brouillon', groupe: 'clients' },
  { nom: 'rapport_remis', groupe: 'clients', souples: [['document_id', 'document']] },
  { nom: 'page_contenu', groupe: 'contenu', tenant: true, contenuEdite: true },
  { nom: 'reglage', groupe: 'contenu', tenant: true },
  { nom: 'liste_valeur', groupe: 'listes', tenant: true },
  { nom: 'note_marche', groupe: 'actus', tenant: true, contenuEdite: true },
  { nom: 'actu', groupe: 'actus', tenant: true, contenuEdite: true },
];

/** Réglages propres à l'installation d'arrivée : le thème et les adresses se règlent là-bas, jamais depuis la démonstration. */
export const REGLAGES_NON_TRANSFERES = ['theme', 'hote_public', 'hote_espace'];

/** D1 refuse une instruction de plus de 100 Ko : au-delà de cette taille, la ligne est écartée et signalée. */
export const TAILLE_MAX_INSTRUCTION = 90_000;

export interface SchemaTable {
  colonnes: { name: string; notnull: boolean; pk: number }[];
  /** Clés étrangères : colonne locale, table visée. */
  fks: { from: string; table: string }[];
}

export interface Entree {
  /** Schéma de la table dans la base SOURCE. */
  schema(table: string): SchemaTable;
  /** Toutes les lignes de la table dans la base SOURCE (le module filtre lui-même par cabinet). */
  lignes(table: string): Ligne[];
}

export interface OptionsTransfert {
  groupes: Groupe[];
  tenantSource: string;
  tenantCible: string;
  /** Identifiants du jeu de démonstration (seeds/*.sql) : leurs lignes ne sont pas transférées. */
  idsJeuDemo: Set<string>;
  /** Clés primaires déjà présentes dans la cible, par table (voir `clePrimaire`) : une collision refuse le transfert. */
  idsCible?: Record<string, Set<string>>;
  /** Courriels de comptes déjà présents dans le cabinet cible. */
  emailsCible?: Set<string>;
  /** Date d'établissement, pour l'en-tête du fichier. */
  date: string;
}

export interface BilanTable {
  lues: number;
  transferees: number;
  jeuDemo: number;
  /** Écartées parce qu'une référence obligatoire pointe une ligne non transférée. */
  orphelines: number;
  /** Écartées pour une autre raison (taille, fichier absent de la cible…). */
  autres: number;
  /** Références vidées (colonne facultative vers une ligne non transférée). */
  videes: number;
}

export interface ResultatTransfert {
  sql: string;
  bilan: Record<string, BilanTable>;
  avertissements: string[];
  /** Collisions avec la cible : si la liste n'est pas vide, `sql` est vide et le transfert est refusé. */
  collisions: string[];
}

/** Littéral SQL d'une valeur : texte entre apostrophes doublées, entier ou réel tel quel, NULL, octets en X'hex'. */
export function litteral(v: Valeur): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`Valeur numérique impossible à transférer : ${v}`);
    return String(v);
  }
  if (Array.isArray(v)) return `X'${v.map((o) => o.toString(16).padStart(2, '0')).join('')}'`;
  return `'${v.replace(/'/g, "''")}'`;
}

const ident = (n: string): string => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) throw new Error(`Nom de colonne ou de table inattendu : ${n}`);
  return n;
};

/** La clé primaire d'une ligne, colonnes jointes par « | » ; null pour une table sans clé primaire. */
export function clePrimaire(sch: SchemaTable, l: Ligne): string | null {
  const cols = sch.colonnes.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
  return cols.length === 0 ? null : cols.map((c) => String(l[c.name])).join('|');
}

const vide = (): BilanTable => ({ lues: 0, transferees: 0, jeuDemo: 0, orphelines: 0, autres: 0, videes: 0 });

export function construireTransfert(entree: Entree, o: OptionsTransfert): ResultatTransfert {
  if (!o.tenantSource || !o.tenantCible) throw new Error('Cabinet source et cabinet cible obligatoires.');
  if (o.groupes.length === 0) throw new Error('Aucun groupe choisi : rien à transférer.');
  const choisies = TABLES.filter((t) => o.groupes.includes(t.groupe));
  const bilan: Record<string, BilanTable> = {};
  const avertissements: string[] = [];
  const collisions: string[] = [];
  const instructions: string[] = [];
  /** Identifiants (clé primaire « id ») transférés, par table, pour décider du sort des enfants. */
  const gardees = new Map<string, Set<string>>();
  const reportees: { table: string; col: string; val: string; id: string }[] = [];

  // Documents qui portent un contenu généré (PDF stocké en base) ou un fichier : ni l'un ni l'autre ne passe par un fichier SQL.
  const documentsAvecContenu = new Set<string>();
  if (choisies.some((t) => t.nom === 'document')) {
    for (const l of entree.lignes('document_contenu')) documentsAvecContenu.add(String(l.document_id));
  }

  for (const def of choisies) {
    const b = (bilan[def.nom] = vide());
    const sch = entree.schema(def.nom);
    const colonnes = sch.colonnes.map((c) => ident(c.name));
    const aId = colonnes.includes('id');
    const fks = sch.fks.filter((f) => f.table !== 'tenant');
    const soi = fks.filter((f) => f.table === def.nom);
    const parents = fks.filter((f) => f.table !== def.nom);
    // Une clé primaire texte n'est pas déclarée NOT NULL par SQLite, mais elle ne peut pas être vide pour autant.
    const notnull = new Map(sch.colonnes.map((c) => [c.name, c.notnull || c.pk > 0] as const));
    if (!def.tenant && !parents.some((f) => notnull.get(f.from))) {
      throw new Error(`La table ${def.nom} n'a ni colonne de cabinet ni référence obligatoire : impossible de la rattacher au cabinet.`);
    }
    const sortie = new Set<string>();
    gardees.set(def.nom, sortie);
    const tenantCol = colonnes.includes('tenant_id');
    const lignes = entree.lignes(def.nom).filter((l) => !def.tenant || !tenantCol || l.tenant_id === o.tenantSource);
    b.lues = lignes.length;
    const aInserer: { ligne: Ligne; id: string | null }[] = [];

    for (const brut of lignes) {
      const l: Ligne = { ...brut };
      const id = aId ? String(l.id) : null;
      // 1. Le jeu de démonstration.
      if (id !== null && !def.contenuEdite && o.idsJeuDemo.has(id)) { b.jeuDemo += 1; continue; }
      // 2. Les filtres propres à une table.
      if (def.nom === 'utilisateur' && l.role !== 'viewer') { b.autres += 1; continue; }
      if (def.nom === 'reglage' && REGLAGES_NON_TRANSFERES.includes(String(l.cle))) { b.autres += 1; continue; }
      if (def.nom === 'document' && (l.cle_fichier !== null || documentsAvecContenu.has(String(l.id)))) { b.autres += 1; continue; }
      // 3. Les références : vidées si facultatives, sinon la ligne est écartée.
      let orpheline = false;
      for (const f of parents) {
        const val = l[f.from];
        if (val === null || val === undefined) continue;
        if (gardees.get(f.table)?.has(String(val))) continue;
        if (notnull.get(f.from)) { orpheline = true; break; }
        l[f.from] = null;
        b.videes += 1;
      }
      if (orpheline) { b.orphelines += 1; continue; }
      for (const [col, tableVisee] of def.souples ?? []) {
        const val = l[col];
        if (val !== null && val !== undefined && !gardees.get(tableVisee)?.has(String(val))) { l[col] = null; b.videes += 1; }
      }
      // 4. Ce qui ne se transporte pas : un fichier du stockage (R2) n'existe pas dans la cible.
      if (def.nom === 'contact' && l.logo_cle !== null && l.logo_cle !== undefined) { l.logo_cle = null; b.videes += 1; }
      // 5. Le cabinet d'arrivée.
      if (tenantCol) l.tenant_id = o.tenantCible;
      aInserer.push({ ligne: l, id });
    }

    for (const { ligne: l, id } of aInserer) {
      // Les références d'une table à elle-même (apporteur d'un contact) s'ajoutent après coup : l'ordre des lignes n'a plus d'importance.
      const reporter: [string, Valeur][] = [];
      for (const f of soi) {
        if (l[f.from] !== null && l[f.from] !== undefined) { reporter.push([f.from, l[f.from]]); l[f.from] = null; }
      }
      const sql = `INSERT INTO ${def.nom} (${colonnes.join(', ')}) VALUES (${colonnes.map((c) => litteral(l[c] ?? null)).join(', ')});`;
      if (sql.length > TAILLE_MAX_INSTRUCTION) {
        b.autres += 1;
        avertissements.push(`${def.nom}${id ? ` ${id}` : ''} : ligne trop volumineuse pour D1 (${sql.length} caractères), non transférée.`);
        continue;
      }
      instructions.push(sql);
      const cle = clePrimaire(sch, l);
      if (id !== null) sortie.add(id);
      else if (cle !== null) sortie.add(cle);
      b.transferees += 1;
      for (const [col, val] of reporter) reportees.push({ table: def.nom, col: ident(col), val: String(val), id: String(id) });
      // Une collision avec la cible se détecte ici, une fois la ligne retenue.
      if (cle !== null && o.idsCible?.[def.nom]?.has(cle)) collisions.push(`${def.nom} : ${cle} existe déjà dans la cible.`);
      if (def.nom === 'utilisateur' && o.emailsCible?.has(String(l.email).toLowerCase())) collisions.push(`utilisateur : le courriel ${l.email} existe déjà dans le cabinet cible.`);
    }
  }

  // Les références reportées visent des lignes de la même table : on ne garde que celles dont la cible a bien été transférée.
  const retenues = reportees.filter((r) => gardees.get(r.table)?.has(r.val));
  const utiles = retenues.map((r) => `UPDATE ${r.table} SET ${r.col} = ${litteral(r.val)} WHERE id = ${litteral(r.id)};`);
  const retirees = reportees.length - retenues.length;
  if (retirees > 0) avertissements.push(`${retirees} référence(s) d'une fiche vers une autre fiche non transférée ont été laissées vides.`);

  if (documentsAvecContenu.size > 0) {
    const n = bilan.document?.autres ?? 0;
    if (n > 0) avertissements.push(`${n} document(s) ne sont pas transférés : un rapport généré ou un fichier ne passe pas par un fichier SQL (à régénérer ou à redéposer dans la cible).`);
  }

  const total = Object.values(bilan).reduce((n, b) => n + b.transferees, 0);
  if (collisions.length > 0) return { sql: '', bilan, avertissements, collisions };
  const entete = [
    `-- Transfert du cabinet ${o.tenantSource} vers ${o.tenantCible}, établi le ${o.date}.`,
    `-- Groupes : ${o.groupes.join(', ')}. ${total} ligne(s). À RELIRE avant d'être appliqué : il ne contient que des INSERT.`,
    '-- Ce fichier contient des données personnelles : ne jamais le déposer dans le dépôt Git ni le partager.',
  ];
  const fin = [`UPDATE version_locataire SET version = version + 1 WHERE tenant_id = ${litteral(o.tenantCible)};`];
  return { sql: [...entete, ...instructions, ...utiles, ...fin, ''].join('\n'), bilan, avertissements, collisions };
}

/** Les identifiants entre apostrophes d'un fichier seeds/*.sql : c'est la liste des lignes du jeu de démonstration. */
export function idsDuJeuDemo(contenuSeeds: string[]): Set<string> {
  const ids = new Set<string>();
  for (const sql of contenuSeeds) for (const m of sql.matchAll(/'([A-Za-z0-9_-]{3,})'/g)) ids.add(m[1]);
  return ids;
}
