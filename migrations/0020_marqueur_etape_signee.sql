-- Marqueur d'étape « signe » : l'étape posée sur un contact quand son espace client est créé (src/lib/marqueurs.ts).
-- Cabinets déjà créés : on le pose sur leur étape « signe » d'origine, si elle n'a pas d'autre rôle.
UPDATE liste_valeur SET marqueur = 'signe' WHERE liste = 'etape' AND cle = 'signe' AND marqueur IS NULL;
