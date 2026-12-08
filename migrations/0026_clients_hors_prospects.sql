-- Montée de version : un contact devenu client avant la recette gérant (promotion, ou adresse rattachée par la 0022) gardait son
-- type « prospect » et son étape : il restait dans le parcours des prospects. On l'aligne sur ce que fait la création d'un espace
-- client (src/lib/personnes.ts, passerelle.ts). Un contact déjà typé « client » n'est pas touché, même s'il est aussi prospect.
CREATE TABLE migration_0026 AS
  SELECT c.id, c.tenant_id FROM contact c
   WHERE c.viewer_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM contact_type t JOIN liste_valeur l ON l.tenant_id = t.tenant_id AND l.liste = 'type_contact' AND l.cle = t.type
                  WHERE t.contact_id = c.id AND l.marqueur = 'parcours' AND l.actif = 1)
     AND NOT EXISTS (SELECT 1 FROM contact_type t JOIN liste_valeur l ON l.tenant_id = t.tenant_id AND l.liste = 'type_contact' AND l.cle = t.type
                      WHERE t.contact_id = c.id AND l.marqueur = 'client')
     AND EXISTS (SELECT 1 FROM liste_valeur l WHERE l.tenant_id = c.tenant_id AND l.liste = 'type_contact' AND l.marqueur = 'client' AND l.actif = 1);

UPDATE contact SET etape = COALESCE(
    (SELECT cle FROM liste_valeur l WHERE l.tenant_id = contact.tenant_id AND l.liste = 'etape' AND l.marqueur = 'signe' AND l.actif = 1 ORDER BY ordre, cle LIMIT 1),
    etape)
 WHERE id IN (SELECT id FROM migration_0026);

DELETE FROM contact_type
 WHERE contact_id IN (SELECT id FROM migration_0026)
   AND type IN (SELECT cle FROM liste_valeur l WHERE l.tenant_id = contact_type.tenant_id AND l.liste = 'type_contact' AND l.marqueur = 'parcours');

INSERT INTO contact_type (tenant_id, contact_id, type)
  SELECT m.tenant_id, m.id,
         (SELECT cle FROM liste_valeur l WHERE l.tenant_id = m.tenant_id AND l.liste = 'type_contact' AND l.marqueur = 'client' AND l.actif = 1 ORDER BY ordre, cle LIMIT 1)
    FROM migration_0026 m;

DROP TABLE migration_0026;
