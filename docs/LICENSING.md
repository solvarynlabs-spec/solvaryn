# Licences

## Principe

Une licence est un fichier JSON signé avec Ed25519 :

```json
{
  "payload": {
    "v": 1,
    "licenseId": "…",
    "product": "erp",
    "customer": "SARL Exemple",
    "kind": "subscription",
    "modules": ["core", "catalog", "stock", "pos"],
    "maxUsers": 5,
    "issuedAt": "2026-01-01",
    "expiresAt": "2027-01-01",
    "machineId": "optionnel"
  },
  "signature": "base64…"
}
```

La signature porte sur le JSON canonique du `payload` (clés triées). L'application ne contient que la clé publique (`electron/main/core/license-public-key.ts`) : elle vérifie hors ligne et ne peut pas fabriquer de licence.

## Types

| Type | Comportement |
| --- | --- |
| Essai | 30 jours à partir de la première installation, tous les modules de l'édition, sans fichier. |
| Abonnement | Date d'expiration ; bandeau d'avertissement 14 jours avant. |
| Perpétuelle | Pas d'expiration. |

À l'expiration, l'application passe en **lecture seule** : consultation, exports, impressions et sauvegardes restent possibles, mais aucune écriture. Les données ne sont jamais bloquées.

Contrôles : signature, produit, poste (si `machineId` est renseigné), expiration, nombre d'utilisateurs actifs, et recul de l'horloge système de plus de 36 heures (date la plus récente vue mémorisée).

## Émettre une licence : Solvaryn Licences

Toutes les licences des 8 applications sont délivrées par **une seule application d'administration**, réservée à l'éditeur : **Solvaryn Licences** (`admin/`).

- Installateur : `npm run package:admin` → `release/installateurs/Solvaryn-Licences-Setup.exe` (données dans `%APPDATA%\Solvaryn\licences`). En développement : `npm run admin`.
- **Un seul administrateur**, créé au premier lancement (nom + mot de passe de 10 caractères minimum). Verrouillage après 5 essais, déconnexion automatique après 15 minutes d'inactivité.
- **Clé de signature** : au premier lancement, importer `tools/license/private-key.pem` (l'application vérifie qu'elle correspond à la clé publique des 8 applications). Elle est stockée **chiffrée** (AES-256-GCM, clé dérivée du mot de passe par scrypt) et n'est déchiffrée qu'en mémoire pendant la session. L'installateur ne contient aucune clé privée.
- **Nouvelle licence** : client, produit (les modules de l'édition sont pré-cochés, dépendances respectées), type (essai, abonnement, à vie), durée ou date, utilisateurs maximum, ID machine du client, prix, notes. Chaque licence est vérifiée avec la clé publique des applications avant d'être enregistrée.
- Le résultat est une **clé `SLV1-…`** à copier (ou un fichier `.lic`). Le client la colle dans **Administration › Licence** de son application ; espaces et retours à la ligne sont ignorés.
- **Registre** : recherche, filtres produit/statut, export CSV, renouvellement, révocation (inscrite au registre), journal de toutes les actions, sauvegarde du registre.

L'ID machine s'affiche chez le client dans **Administration › Licence**. Une licence liée à un poste est refusée sur un autre.

Les scripts en ligne de commande restent disponibles pour l'automatisation : `npm run license:keygen` (nouvelle paire de clés, à faire une seule fois ; il faut alors reconstruire les 8 applications) et `npm run license:issue -- --product erp --customer "SARL Exemple" --kind subscription --modules core,catalog,stock --days 365`.

**La clé privée doit rester hors du dépôt et hors des postes clients.** Si elle fuit, regénérer la paire et republier toutes les éditions.

## Ce qui n'est pas inclus

Aucun service de paiement ni serveur de licences en ligne n'est intégré ou simulé. Pour une vente en ligne, un service serveur devra appeler l'équivalent de `tools/license/issue.mjs` après paiement et envoyer le fichier au client ; le contrat d'API prévu est dans `marketplace/openapi.yaml`.
