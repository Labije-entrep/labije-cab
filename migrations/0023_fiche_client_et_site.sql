-- Recette gérant, lot 4 : fiche client, données de suivi, « Mon site ».

-- 1. Le type d'une enveloppe (PEA, assurance-vie…) : une liste du cabinet de plus.
ALTER TABLE enveloppe ADD COLUMN type TEXT;
INSERT OR IGNORE INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif)
  SELECT t.tenant_id, 'type_enveloppe', v.column1, v.column2, v.column3, 1
    FROM (SELECT DISTINCT tenant_id FROM liste_valeur) t,
         (VALUES ('assurance_vie', 'Assurance-vie', 1), ('pea', 'PEA', 2), ('compte_titres', 'Compte-titres', 3),
                 ('capitalisation', 'Contrat de capitalisation', 4), ('per', 'PER', 5), ('livrets', 'Livrets et comptes', 6),
                 ('immobilier_direct', 'Immobilier en direct', 7), ('enveloppe_autre', 'Autre', 8)) v;

-- 2. Trois classes d'actifs qui manquaient.
INSERT OR IGNORE INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif)
  SELECT t.tenant_id, 'classe_actif', v.column1, v.column2, v.column3, 1
    FROM (SELECT DISTINCT tenant_id FROM liste_valeur WHERE liste = 'classe_actif') t,
         (VALUES ('fonds_euros', 'Fonds en euros', 20), ('monetaire', 'Monétaire', 21), ('classe_autre', 'Autre', 22)) v;

-- 3. Les dates et montants de suivi d'un client (aide au suivi, rien n'est vérifié par le logiciel).
ALTER TABLE fiche ADD COLUMN objectifs TEXT;
ALTER TABLE fiche ADD COLUMN profil_maj_le TEXT;
ALTER TABLE fiche ADD COLUMN revue_le TEXT;
ALTER TABLE fiche ADD COLUMN der_le TEXT;
ALTER TABLE fiche ADD COLUMN lettre_mission_le TEXT;
ALTER TABLE fiche ADD COLUMN rapport_conseil_le TEXT;
ALTER TABLE fiche ADD COLUMN identite_expire_le TEXT;
ALTER TABLE fiche ADD COLUMN vigilance_le TEXT;
ALTER TABLE fiche ADD COLUMN dettes_cents INTEGER;
ALTER TABLE fiche ADD COLUMN liquidites_dispo_cents INTEGER;

-- 4. Les honoraires prélevés sur les avoirs : une trace pour le client. Les valorisations saisies les ont déjà déduits.
CREATE TABLE honoraire (
  id TEXT PRIMARY KEY, viewer_id TEXT NOT NULL REFERENCES utilisateur(id),
  date TEXT NOT NULL, montant_cents INTEGER NOT NULL, libelle TEXT, cree_le TEXT NOT NULL
);
CREATE INDEX idx_honoraire_viewer ON honoraire(viewer_id, date);

-- 5. Le brouillon d'une page du site (aperçu avant publication) et le fichier d'un document de la bibliothèque.
ALTER TABLE page_contenu ADD COLUMN brouillon_json TEXT;
ALTER TABLE document_interne ADD COLUMN cle_fichier TEXT;

-- 6. Un mouvement n'a plus qu'un statut : l'avancement et « en cours » s'en déduisent (marqueur « clos », puis rang du statut).
UPDATE mouvement SET en_cours = 0, etape = 0 WHERE EXISTS (
  SELECT 1 FROM utilisateur u JOIN liste_valeur l ON l.tenant_id = u.tenant_id AND l.liste = 'statut_mouvement' AND l.cle = mouvement.statut
   WHERE u.id = mouvement.viewer_id AND l.marqueur = 'clos');
UPDATE mouvement SET en_cours = 1, etape = MAX(1, MIN(3, (
  SELECT COUNT(*) FROM utilisateur u
    JOIN liste_valeur moi ON moi.tenant_id = u.tenant_id AND moi.liste = 'statut_mouvement' AND moi.cle = mouvement.statut
    JOIN liste_valeur l ON l.tenant_id = u.tenant_id AND l.liste = 'statut_mouvement' AND COALESCE(l.marqueur, '') <> 'clos' AND l.ordre <= moi.ordre
   WHERE u.id = mouvement.viewer_id)))
 WHERE NOT EXISTS (
  SELECT 1 FROM utilisateur u JOIN liste_valeur l ON l.tenant_id = u.tenant_id AND l.liste = 'statut_mouvement' AND l.cle = mouvement.statut
   WHERE u.id = mouvement.viewer_id AND l.marqueur = 'clos');
