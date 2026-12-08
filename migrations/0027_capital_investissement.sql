-- Vocabulaire : la classe « Private equity » s'appelle « Capital-investissement ». Seul le libellé resté d'origine change :
-- un cabinet qui l'a renommé garde son choix. La clé ne bouge pas.
UPDATE liste_valeur SET libelle = 'Capital-investissement' WHERE liste = 'classe_actif' AND cle = 'private_equity' AND libelle = 'Private equity';
