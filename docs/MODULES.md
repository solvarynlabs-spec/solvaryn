# Modules

Définis dans `shared/modules.ts`. Une édition embarque une liste de modules (`products/<id>/manifest.json`, champ `enabledModules`) ; la licence indique ceux qui sont achetés ; l'administrateur peut ensuite activer ou désactiver chacun dans **Administration › Modules**. Un module est actif si les trois conditions sont réunies et que ses dépendances sont actives. Les données d'un module désactivé sont conservées.

| Module | Dépend de | S'intègre avec | Contenu |
| --- | --- | --- | --- |
| `core` (obligatoire) | — | — | Utilisateurs, rôles, paramètres, audit, sauvegardes, licence, notifications |
| `catalog` | — | — | Produits, catégories, taux de TVA |
| `stock` | catalog | pos, invoice | Dépôts, niveaux, mouvements (CMUP), transferts, inventaires, fournisseurs, alertes de stock bas |
| `pos` | catalog | stock, finance | Caisse tactile et clavier, code-barres, sessions avec fond et écart, tickets, remboursements |
| `invoice` | catalog | stock, finance, crm | Devis, factures, avoirs, paiements partiels, droit de timbre, montant en lettres, relances d'échéance |
| `crm` | — | invoice | Prospects, pipeline en glisser-déposer, opportunités, activités et calendrier |
| `hr` | — | payroll | Employés, départements, types et demandes de congé, soldes, calendrier des absences |
| `finance` | — | pos, invoice, payroll | Comptes (caisse, banque, CCP), écritures, catégories, virements internes, tableau de trésorerie |
| `payroll` | hr | finance | Paie mensuelle, bulletins PDF, CNAS, IRG, simulateur |
| `reports` | — | — | CA, meilleurs produits, TVA collectée, balance âgée, valorisation du stock, paie annuelle |

## Intégrations (bus d'événements)

| Événement | Effet si le module cible est actif |
| --- | --- |
| `pos.sale.completed` | Stock : sortie de stock du dépôt de la caisse. |
| `pos.sale.refunded` | Stock : retour en stock. |
| `pos.session.closed` | Finance : recettes de la session (net des remboursements) sur le compte caisse. |
| `invoice.issued` | Stock : sortie pour les lignes produit des factures (entrée pour les avoirs). |
| `invoice.cancelled` | Stock : annulation des mouvements de la facture. |
| `invoice.payment.recorded` | Finance : recette sur le compte choisi. |
| `payroll.run.paid` | Finance : dépense des salaires nets. |

## Règles fiscales algériennes (`shared/calc.ts`)

- TVA 19 %, 9 % et exonéré, par ligne, avec récapitulatif par taux.
- Droit de timbre sur les paiements en espèces : 1 %, minimum 5 DA, maximum 10 000 DA (réglable).
- IRG : barème mensuel 2022 (0 % jusqu'à 20 000 DA, 23 %, 27 %, 30 %, 33 %, 35 %), abattement de 40 % borné à 1 000–1 500 DA, exonération jusqu'à 30 000 DA et lissage entre 30 000 et 35 000 DA (réglables).
- CNAS : 9 % salarié, 26 % employeur (réglables).
- Repos hebdomadaire vendredi et samedi (réglable) ; absences déduites au prorata des jours ouvrés.

Ces règles doivent être vérifiées par un expert-comptable à chaque loi de finances ; elles sont toutes modifiables dans **Paramètres › Paie** et **Paramètres › Taxes**.

## Ajouter un module

1. Déclarer l'identifiant, les permissions, les dépendances et les intégrations dans `shared/modules.ts`.
2. Créer `electron/main/modules/<id>.ts` (méthodes, abonnements, tâches) et l'enregistrer dans `electron/main/app.ts`.
3. Ajouter les tables au schéma, puis `npm run db:generate`.
4. Ajouter les écrans dans `src/app/pages/<id>/`, les routes dans `src/App.tsx`, l'entrée de menu dans `src/app/nav.ts`.
5. Ajouter les traductions ; `npm test` signale les clés manquantes.
