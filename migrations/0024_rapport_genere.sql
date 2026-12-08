-- Recette gérant, lot 5 : le rapport trimestriel fabriqué par le cabinet, relu puis publié, et le journal des rapports remis.

-- 1. Le brouillon d'un rapport : seul le mot du conseiller se saisit, les chiffres viennent des arrêtés. Jamais visible du client.
CREATE TABLE rapport_brouillon (
  viewer_id TEXT NOT NULL REFERENCES utilisateur(id), trimestre TEXT NOT NULL,
  commentaire TEXT NOT NULL DEFAULT '', maj_le TEXT NOT NULL,
  PRIMARY KEY (viewer_id, trimestre)
);

-- 2. Le PDF fabriqué est conservé en base, tel qu'il a été publié : il ne change plus, et ne dépend d'aucun stockage de fichiers.
--    document.cle_fichier vaut alors « base:<id du document> ». Les PDF déposés à la main restent dans R2.
CREATE TABLE document_contenu (
  document_id TEXT PRIMARY KEY REFERENCES document(id) ON DELETE CASCADE,
  pdf BLOB NOT NULL
);

-- 3. Le journal des rapports remis : quoi, quand, à qui. Il survit au remplacement ou au retrait d'un fichier.
CREATE TABLE rapport_remis (
  id TEXT PRIMARY KEY, viewer_id TEXT NOT NULL REFERENCES utilisateur(id), document_id TEXT,
  titre TEXT NOT NULL, trimestre TEXT, origine TEXT NOT NULL, publie_le TEXT NOT NULL, publie_par TEXT,
  destinataire TEXT NOT NULL, prevenu_le TEXT
);
CREATE INDEX idx_rapport_remis_viewer ON rapport_remis(viewer_id, trimestre);

-- Les rapports trimestriels déjà déposés entrent au journal.
INSERT INTO rapport_remis (id, viewer_id, document_id, titre, trimestre, origine, publie_le, destinataire)
  SELECT 'rm-' || d.id, d.viewer_id, d.id, d.titre, d.trimestre, 'depot', COALESCE(d.envoye_le, d.date), u.email
    FROM document d JOIN utilisateur u ON u.id = d.viewer_id WHERE d.trimestre IS NOT NULL;
