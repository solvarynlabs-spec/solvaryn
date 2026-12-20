# Solvaryn

Logiciel de gestion de bureau pour Windows, modulaire et hors ligne : point de vente, stock, facturation, CRM, ressources humaines, trésorerie, paie et rapports, adapté à la législation algérienne (TVA, droit de timbre, IRG, CNAS) et disponible en français, anglais et arabe (de droite à gauche).

Un seul dépôt produit huit éditions commerciales (ERP, POS, Stock, Invoice, CRM, HR, Finance, Payroll). Chaque édition embarque les modules de `products/<id>/manifest.json` ; la licence décide lesquels sont actifs.

## Prérequis

- Windows 10 ou 11 (x64)
- Node.js 22 ou plus récent, npm 10 ou plus récent

Aucun compilateur C++ n'est nécessaire : la base SQLite utilise le module `node:sqlite` intégré à Electron.

## Démarrer

```powershell
npm install
npm run dev
```

`npm run dev` lance Vite, compile le processus principal en mode surveillance et ouvre Electron. Pour une autre édition : `$env:SOLVARYN_PRODUCT="pos"; npm run dev`.

Au premier lancement, l'application demande le nom de l'entreprise et crée le compte administrateur. Elle démarre vide : aucune donnée de démonstration n'est fournie.

Les licences des 8 applications sont délivrées par une seule application d'administration, **Solvaryn Licences** (`npm run admin`, installateur `npm run package:admin`) : voir [docs/LICENSING.md](docs/LICENSING.md).

## Commandes

| Commande | Rôle |
| --- | --- |
| `npm run dev` | Développement avec rechargement |
| `npm test` | Tests (moteur, calculs fiscaux, traductions) |
| `npm run typecheck` | Vérification TypeScript (interface et processus principal) |
| `npm run build` | Compilation complète dans `dist/` et `dist-electron/` |
| `npm run package -- erp` | Installateur Windows de l'édition `erp` dans `release/erp/` |
| `npm run db:generate` | Génère une migration après modification du schéma |
| `npm run license:keygen` | Crée la paire de clés de signature des licences (une seule fois) |
| `npm run license:issue -- …` | Émet un fichier de licence signé |

## Documentation

- [Architecture](docs/ARCHITECTURE.md) : processus, sécurité, flux des données
- [Base de données](docs/DATABASE.md) : schéma, migrations, transactions, sauvegardes
- [Modules](docs/MODULES.md) : modules, dépendances, intégrations
- [Licences](docs/LICENSING.md) : essai, abonnement, perpétuelle, émission
- [Développement](docs/DEVELOPMENT.md) : conventions, ajout d'un écran ou d'un module
- [Déploiement](docs/DEPLOYMENT.md) : installateur, signature de code, mises à jour
- [Contrats Marketplace](marketplace/openapi.yaml)

## Ce qui dépend d'un service externe

L'application est complète et autonome sur un poste. Les éléments suivants demandent une infrastructure qui n'est pas dans ce dépôt :

- **Mises à jour automatiques** : un serveur HTTPS qui héberge les installateurs et `latest.yml` (voir [Déploiement](docs/DEPLOYMENT.md)).
- **Signature de code** : un certificat Authenticode, sans lequel Windows SmartScreen avertit à l'installation.
- **Synchronisation cloud** et **Marketplace** : seules les interfaces existent (file `sync_outbox`, contrat OpenAPI). Aucun serveur n'est fourni ni simulé.
- **Vente de licences** : les licences sont émises hors ligne avec `npm run license:issue` ; aucun paiement en ligne n'est intégré.
