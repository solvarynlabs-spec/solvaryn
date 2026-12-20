# Développement

## Arborescence

```
electron/main/        processus principal (moteur, base, modules, fenêtre)
electron/preload/     pont sécurisé window.solvaryn
shared/               code commun : modules, rôles, ressources, calculs fiscaux, réglages, traductions
src/                  interface React
products/<id>/        manifestes des éditions
tools/                compilation, empaquetage, migrations, licences
archive/src-tauri/    ancienne coquille Tauri (icônes réutilisées)
```

## Conventions

- Montants en unités mineures, taux en points de base (voir [Base de données](DATABASE.md)).
- Les erreurs métier lèvent `AppError(code, "cle.de.traduction")` ; l'interface affiche la traduction.
- Toute écriture passe par une méthode RPC déclarée avec sa permission et son schéma zod : jamais d'accès direct à la base depuis l'interface.
- Les textes visibles passent par `t("cle")`. `npm test` vérifie les trois langues.
- Les fichiers volumineux s'écrivent par l'éditeur plutôt que par des commandes shell (limites de longueur de Windows).

## Ajouter un écran pour une ressource simple

1. Décrire la ressource dans `shared/resources.ts` (champs, types, liste, recherche, filtre, permission).
2. Créer la table dans le schéma et générer la migration.
3. Dans l'interface : `<ResourcePage resource="ma_ressource" />` fournit la liste paginée, la recherche, les filtres, le tri, l'export CSV/Excel/PDF, l'impression et le formulaire.
4. Ajouter les clés `res.ma_ressource.*` et `field.*` aux traductions.

## Tests

```powershell
npm test
```

- `shared/calc.test.ts` : TVA, timbre, IRG, CNAS, jours ouvrés, montant en lettres.
- `electron/main/app.test.ts` : moteur complet sur une base temporaire (authentification, RBAC, ressources, stock, caisse, facturation, paie, licences et clés SLV1, modules, sauvegardes, absence de démonstration).
- `shared/messages/i18n.test.ts` : complétude et cohérence des traductions.

Test de bout en bout de l'interface réelle (ouvre une fenêtre pendant environ une minute) :

```powershell
npm run build
$env:SOLVARYN_SMOKE="$env:TEMP\solvaryn-smoke"; npx electron .
```

Les captures et `problems.json` sont dans `$env:TEMP\solvaryn-smoke\shots`.

## Particularités de l'environnement

- npm 11 bloque les scripts d'installation par défaut : après `npm install`, si `node_modules/electron/dist` est vide, lancer `node node_modules/electron/install.js`.
- La base utilise `node:sqlite` (intégré à Electron 45 / Node 24) : pas besoin de Visual Studio Build Tools.
