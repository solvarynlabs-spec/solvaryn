# Architecture

## Vue d'ensemble

```
┌──────────────── Processus de rendu (Chromium, sandbox) ────────────────┐
│ React 19 · React Router (HashRouter) · Zustand · Tailwind · Recharts   │
│ window.solvaryn.rpc(method, payload)    ← seule porte vers le système  │
└──────────────────────────────┬─────────────────────────────────────────┘
                               │ IPC (contextBridge, ipcRenderer.invoke)
┌──────────────────────────────┴─────────────── Processus principal ─────┐
│ electron/main/index.ts   fenêtre, protocole app://, CSP, IPC, mises à  │
│                          jour, notifications système, journal          │
│ electron/main/app.ts     createApp() : routeur + modules + ports       │
│ core/router.ts           liste blanche → module actif → session →      │
│                          verrouillage → permission → licence → zod →   │
│                          transaction                                   │
│ modules/*.ts             logique métier par module                     │
│ core/*                   licence, sauvegardes, documents, exports      │
│ db/*                     SQLite (node:sqlite) + Drizzle ORM            │
└────────────────────────────────────────────────────────────────────────┘
```

Le code Electron (fenêtres, boîtes de dialogue, impression) est isolé derrière deux interfaces, `OutputPort` et `PlatformPort`. Tout le reste (`createApp`) tourne dans Node pur, ce qui permet de le tester avec Vitest sans Electron.

## Sécurité

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- Le preload n'expose que `rpc`, les contrôles de fenêtre et un abonnement aux événements.
- L'interface est servie par le protocole privilégié `app://solvaryn`, lu directement sur disque, avec protection contre la traversée de chemin, un en-tête Content-Security-Policy strict (`script-src 'self'`) et `nosniff`.
- Les requêtes réseau du moteur Chromium sont limitées à l'application elle-même ; les permissions (caméra, notifications web…) sont refusées ; la navigation, `window.open` et les `<webview>` sont bloqués. Les liens https s'ouvrent dans le navigateur du système.
- Chaque appel IPC vérifie que l'émetteur est la fenêtre principale.
- Le routeur applique, dans l'ordre : méthode connue, module actif, session valide, session non verrouillée, permission du rôle, licence non expirée pour les écritures, validation zod, puis exécution dans une transaction.
- Mots de passe hachés avec scrypt (sel aléatoire, comparaison à temps constant), blocage après 5 échecs, verrouillage automatique après inactivité, changement de mot de passe forcé possible.
- Champs sensibles (salaires, NSS, NIN, RIB) masqués sans la permission `hr.sensitive`, côté serveur.
- Toute opération sensible est inscrite dans `audit_log`.
- Les exports CSV/Excel neutralisent les formules (`=`, `+`, `-`, `@`).
- Les documents imprimés ou exportés en PDF sont rendus dans une fenêtre cachée sans JavaScript.

## Flux d'un appel

1. L'écran appelle `rpc("invoice.issue", { id })` (`src/lib/rpc.ts`).
2. Le preload transmet à `ipcMain.handle("solvaryn:rpc")`.
3. Le routeur applique les contrôles ci-dessus puis exécute le handler dans `BEGIN IMMEDIATE … COMMIT` (savepoints si imbriqué). Un mutex global sérialise les handlers.
4. Le résultat revient sous la forme `{ ok: true, data }` ou `{ ok: false, error: { code, message, details } }`. `message` est une clé de traduction.

## Modules et événements

Chaque module déclare ses méthodes, ses permissions et ses tâches planifiées. Les modules ne s'appellent pas directement : ils publient des événements (`pos.sale.completed`, `invoice.payment.recorded`, `payroll.run.paid`…) sur un bus interne. Un module intégré s'y abonne uniquement si les deux modules sont actifs (par exemple Stock décrémente les quantités sur `pos.sale.completed`, Finance crée l'écriture de caisse).

Les ressources simples (produits, clients, employés…) sont décrites de façon déclarative dans `shared/resources.ts`. Le même fichier sert au processus principal (validation, colonnes triables et filtrables autorisées, champs sensibles) et à l'interface (formulaires et tableaux générés).

## Interface

- `src/core/app-store.ts` : état global (session, langue, thème, préférences persistées par utilisateur, formatage monétaire et des dates).
- `src/shared/ui/*` : composants de base. `src/shared/data/*` : tableau de données (tri, filtres, pagination, export), formulaires de ressources, graphiques, calendrier.
- `src/app/pages/*` : un fichier par module. Les routes sont gardées par module actif et par permission (`src/App.tsx`).
- Raccourcis clavier globaux : Ctrl+K (palette), Ctrl+B (menu), Ctrl+L (verrouiller), Ctrl+Shift+D (thème), F1 (aide), Alt+1…9 ; et par écran : Ctrl+N, Ctrl+F, Ctrl+S, F5, F2/F9 en caisse.

## Traductions

`shared/messages/{fr,en,ar}.ts`. Le test `shared/messages/i18n.test.ts` parcourt le code, liste toutes les clés utilisées (y compris celles construites à partir des ressources, modules et statuts) et échoue si une langue en oublie une ou si les paramètres `{x}` diffèrent. L'arabe bascule l'interface en `dir="rtl"`.

## Mode hors ligne et synchronisation

Toutes les données vivent dans un fichier SQLite local. Les identifiants sont des UUID et chaque écriture est consignée dans `sync_outbox`, ce qui prépare une synchronisation future sans conflit d'identifiants. Aucun serveur de synchronisation n'est fourni : l'option reste inactive tant qu'une adresse n'est pas configurée.

## Test de fumée

`SOLVARYN_SMOKE=<dossier>` (build non empaqueté) lance l'application sur une base vierge, crée le compte, saisit quelques données réelles (produits, client) par les appels de l'interface, simule des lectures de code-barres, parcourt tous les écrans en français, en arabe sombre et en anglais, enregistre une capture de chaque écran et la liste des erreurs dans `<dossier>/shots/problems.json`.
