-- Deux thèmes seulement (clair, par défaut, et maison) et plus de choix côté client : l'apparence est celle du cabinet.
UPDATE reglage SET valeur = 'clair' WHERE cle = 'theme' AND valeur IN ('nuit', 'foret', 'pierre');
-- La colonne utilisateur.theme (0016) reste, vide : plus rien ne la lit.
UPDATE utilisateur SET theme = NULL WHERE theme IS NOT NULL;
