-- Recette gérant, lot 3 : une page « Aujourd'hui » et une personne = une fiche.
PRAGMA defer_foreign_keys = ON;

-- 1. Une tâche (table sujet) peut n'être liée à aucun contact, et porte son responsable. SQLite ne retire pas un NOT NULL :
--    la table est reconstruite. Rien ne la référence.
CREATE TABLE sujet_nouveau (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenant(id),
  contact_id TEXT REFERENCES contact(id),
  texte TEXT NOT NULL, statut TEXT NOT NULL, echeance TEXT,
  origine TEXT, cree_le TEXT NOT NULL, fait_le TEXT,
  archive INTEGER NOT NULL DEFAULT 0,
  responsable_id TEXT REFERENCES membre(id)
);
INSERT INTO sujet_nouveau (id, tenant_id, contact_id, texte, statut, echeance, origine, cree_le, fait_le, archive)
  SELECT id, tenant_id, contact_id, texte, statut, echeance, origine, cree_le, fait_le, archive FROM sujet;
DROP TABLE sujet;
ALTER TABLE sujet_nouveau RENAME TO sujet;
CREATE INDEX idx_sujet_contact ON sujet(contact_id, statut);
CREATE INDEX idx_sujet_tenant ON sujet(tenant_id, statut, echeance);

-- 2. D'où vient un contact (recommandation, site, réseau…).
ALTER TABLE contact ADD COLUMN origine TEXT;

-- 3. Un client a toujours sa fiche de relation. D'abord rattacher la fiche qui porte déjà son adresse…
UPDATE contact SET viewer_id = (
    SELECT u.id FROM utilisateur u
     WHERE u.role = 'viewer' AND u.tenant_id = contact.tenant_id AND lower(u.email) = lower(contact.email)
       AND NOT EXISTS (SELECT 1 FROM contact c2 WHERE c2.viewer_id = u.id))
 WHERE viewer_id IS NULL AND email IS NOT NULL
   AND id = (SELECT MIN(c3.id) FROM contact c3 WHERE c3.tenant_id = contact.tenant_id AND lower(c3.email) = lower(contact.email) AND c3.viewer_id IS NULL)
   AND EXISTS (SELECT 1 FROM utilisateur u WHERE u.role = 'viewer' AND u.tenant_id = contact.tenant_id AND lower(u.email) = lower(contact.email)
                 AND NOT EXISTS (SELECT 1 FROM contact c2 WHERE c2.viewer_id = u.id));
-- … puis en créer une pour les autres. Identifiant dérivé de celui du client : la migration reste déterministe.
INSERT INTO contact (id, tenant_id, nom, email, etape, viewer_id, cree_le, maj_le)
  SELECT 'ct-' || u.id, u.tenant_id, u.nom, u.email,
         (SELECT cle FROM liste_valeur l WHERE l.tenant_id = u.tenant_id AND l.liste = 'etape' AND l.marqueur = 'signe' AND l.actif = 1 LIMIT 1),
         u.id, u.cree_le, u.cree_le
    FROM utilisateur u
   WHERE u.role = 'viewer' AND NOT EXISTS (SELECT 1 FROM contact c WHERE c.viewer_id = u.id);
INSERT INTO contact_type (tenant_id, contact_id, type)
  SELECT c.tenant_id, c.id, l.cle
    FROM contact c
    JOIN liste_valeur l ON l.tenant_id = c.tenant_id AND l.liste = 'type_contact' AND l.marqueur = 'client' AND l.actif = 1
   WHERE c.id = 'ct-' || c.viewer_id;

-- 4. Des métiers de clients (la liste ne proposait que des prescripteurs) et deux catégories de document pour les rapports.
INSERT OR IGNORE INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif)
  SELECT t.tenant_id, 'metier', v.column1, v.column2, v.column3, 1
    FROM (SELECT DISTINCT tenant_id FROM liste_valeur WHERE liste = 'metier') t,
         (VALUES ('chef_entreprise', 'Chef d’entreprise', 20), ('profession_liberale', 'Profession libérale', 21),
                 ('medecin', 'Médecin', 22), ('cadre_dirigeant', 'Cadre dirigeant', 23), ('retraite', 'Retraité', 24)) v;
INSERT OR IGNORE INTO liste_valeur (tenant_id, liste, cle, libelle, ordre, actif)
  SELECT t.tenant_id, 'categorie_doc', v.column1, v.column2, v.column3, 1
    FROM (SELECT DISTINCT tenant_id FROM liste_valeur WHERE liste = 'categorie_doc') t,
         (VALUES ('rapport', 'Rapport', 20), ('contractuel', 'Contrat', 21)) v;
