# Base de données

## Moteur

SQLite via le module `node:sqlite` intégré à Electron (aucune compilation native), piloté par Drizzle ORM à travers l'adaptateur `sqlite-proxy`. Le fichier est dans `%APPDATA%\Solvaryn\<id>\` (par exemple `…\Solvaryn\erp\solvaryn.db`).

Réglages : `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout`, `synchronous = NORMAL`. Un checkpoint est fait à la fermeture.

## Conventions

- Clés primaires : UUID texte.
- Montants : entiers en unités mineures (centimes). 1 234,56 DA est stocké `123456`.
- Taux : points de base. 19 % est stocké `1900`.
- Dates : texte ISO `YYYY-MM-DD` ; horodatages ISO complets en UTC.
- Suppression logique (`deleted_at`) pour les données de référence ; les documents émis ne sont jamais supprimés, ils sont annulés.
- Numérotation légale continue par type et par année dans `sequences` (`FAC-2026-00001`), attribuée à l'émission seulement.

## Tables

| Domaine | Tables |
| --- | --- |
| Noyau | `company`, `users`, `roles`, `settings`, `module_state`, `licenses`, `audit_log`, `notifications`, `backups`, `sequences`, `demo_records`, `sync_outbox` |
| Catalogue | `tax_rates`, `categories`, `products` |
| Stock | `warehouses`, `suppliers`, `stock_levels`, `stock_moves`, `inventories`, `inventory_lines` |
| Caisse | `cash_sessions`, `sales`, `sale_lines` |
| Facturation | `customers`, `invoices`, `invoice_lines`, `invoice_payments` |
| CRM | `leads`, `pipeline_stages`, `opportunities`, `activities` |
| RH | `departments`, `employees`, `leave_types`, `leave_requests` |
| Trésorerie | `finance_accounts`, `finance_categories`, `finance_transactions` |
| Paie | `pay_runs`, `payslips` |

Le schéma est défini dans `electron/main/db/schema.ts`.

## Migrations

1. Modifier `schema.ts`.
2. `npm run db:generate` : drizzle-kit écrit le SQL dans `drizzle/`, puis `tools/gen-migrations.mjs` l'intègre à `electron/main/db/migrations/`.
3. Au démarrage, les migrations non appliquées s'exécutent dans une transaction et sont inscrites dans `__migrations`.

Ne jamais modifier une migration déjà livrée : en ajouter une nouvelle.

## Transactions

Chaque méthode RPC qui écrit s'exécute dans `BEGIN IMMEDIATE`. Les appels imbriqués utilisent des savepoints. Un mutex sérialise les handlers, ce qui rend les opérations composées (vente → stock → trésorerie) atomiques. Exception volontaire : `auth.login`, pour que le compteur d'échecs soit conservé même quand la connexion échoue.

## Sauvegardes

- Manuelles (bouton) et automatiques (intervalle et rétention réglables, 24 h et 14 copies par défaut).
- Faites avec l'API de sauvegarde en ligne de SQLite : copie cohérente même pendant l'utilisation, avec une somme SHA-256.
- Restauration : vérification d'intégrité (`PRAGMA integrity_check`, présence des tables Solvaryn), copie de sécurité de l'état actuel (`pre-restore`), remplacement, puis migrations éventuelles.
- Dossier configurable (par exemple une clé USB ou un dossier synchronisé).

## Données de démonstration

L'application n'en crée plus. La table `demo_records` reste pour les installations d'une ancienne version : si elle contient des lignes, **Paramètres › Données** propose de retirer exactement ces enregistrements, sans toucher aux données saisies.
