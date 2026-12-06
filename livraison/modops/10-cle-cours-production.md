# Poser la clé des cours de marché en production

*Labije Cab, fiche pratique de l'exploitant (Labije Software). Une page. Elle concerne la plateforme, pas un cabinet : la clé est commune à tous les cabinets.*

## À savoir avant
- Les cours (CAC, S&P 500, Nasdaq, EUR/USD, Brent…) viennent d'**Alpha Vantage**. Sans clé, l'écran Actus du cabinet affiche « clé d'API non configurée » et aucun cours.
- **Une seule clé pour toute la plateforme.** Le forfait gratuit permet **25 appels par jour**, tous cabinets confondus : un appel par symbole et par jour, les symboles identiques de deux cabinets comptant pour un. Au-delà, un forfait payant du fournisseur est nécessaire.
- Un cabinet n'a rien à faire et ne voit jamais la clé.

## 1. Obtenir la clé
1. Allez sur `https://www.alphavantage.co/support/#api-key`.
2. Remplissez le formulaire avec l'adresse de **l'entreprise** (pas une adresse personnelle) : la clé s'affiche aussitôt.
3. Rangez-la dans le gestionnaire de mots de passe de l'entreprise. **Ne la collez dans aucun message, aucune PR, aucun fichier du dépôt.**

## 2. La poser sur les deux Workers
La clé se pose **deux fois** : sur le Worker du site (filet à l'ouverture d'Actus) et sur celui du traitement de nuit (récupération quotidienne). Chaque commande demande la valeur en saisie ; collez-la, puis Entrée.

```bash
npx wrangler secret put COURS_API_KEY -c wrangler.prod.toml
npx wrangler secret put COURS_API_KEY -c wrangler.cron.prod.toml
```

**Preuve :** `npx wrangler secret list -c wrangler.prod.toml` et la même commande avec `wrangler.cron.prod.toml` listent `COURS_API_KEY`.

Aucun redéploiement n'est nécessaire : le secret s'applique à la version en ligne.

## 3. Vérifier
1. Ouvrez l'écran **Actus** d'un cabinet. Les cours apparaissent en quelques secondes (rechargez une fois si besoin).
2. Ouvrez la **console éditeur › incidents** : plus de ligne « Cours : clé d'API absente ». Une ligne `cours_echec` ou `cours_budget` indique un symbole refusé ou le quota du jour atteint.
3. Le lendemain, vérifiez que les cours portent la date du jour : c'est le traitement de nuit.

## Si le quota ne suffit plus
Plus de 25 symboles au total (tous cabinets confondus) : le surplus n'est pas appelé et un incident le signale. Prenez un forfait Alpha Vantage, puis réglez le budget quotidien avec la variable `COURS_BUDGET` (nombre d'appels par jour autorisés) dans `wrangler.prod.toml` et `wrangler.cron.prod.toml`, puis redéployez.

## Changer ou retirer la clé
Refaites la commande de l'étape 2 avec la nouvelle valeur, sur les deux Workers. Pour couper les appels : `npx wrangler secret delete COURS_API_KEY -c wrangler.prod.toml`, et de même pour le traitement.

## Essai en local
Dans le fichier `.dev.vars` du projet (ignoré par Git) : `COURS_API_KEY=votre_clé`, puis relancez le serveur.
