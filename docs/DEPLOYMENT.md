# Déploiement

## Construire un installateur

```powershell
npm run package -- erp
```

Remplacer `erp` par `pos`, `stock`, `invoice`, `crm`, `hr`, `finance` ou `payroll`. Le script `tools/package.mjs` :

1. vérifie les types ;
2. compile l'interface (`dist/`) et le processus principal pour l'édition (`dist-electron/`) ;
3. appelle electron-builder pour produire `release/<édition>/Solvaryn-<Édition>-Setup.exe` (NSIS x64).

`npm run package -- erp --dir` produit seulement le dossier décompressé (`release/erp/win-unpacked/`), utile pour un test rapide.

L'installateur est par utilisateur (pas de droits administrateur requis), laisse choisir le dossier, crée les raccourcis Bureau et Menu Démarrer, et **conserve les données** (`%APPDATA%\Solvaryn\<id>`) à la désinstallation.

La version vient de `package.json` (`version`) ; elle est inscrite dans l'exécutable et dans `latest.yml`, pas dans le nom du fichier.

## Catalogue et installateurs

| Produit          | Installateur               | App ID               | Dossier de données         |
| ---------------- | -------------------------- | -------------------- | -------------------------- |
| Solvaryn POS     | Solvaryn-POS-Setup.exe     | com.solvaryn.pos     | %APPDATA%\Solvaryn\pos     |
| Solvaryn Stock   | Solvaryn-Stock-Setup.exe   | com.solvaryn.stock   | %APPDATA%\Solvaryn\stock   |
| Solvaryn Invoice | Solvaryn-Invoice-Setup.exe | com.solvaryn.invoice | %APPDATA%\Solvaryn\invoice |
| Solvaryn ERP     | Solvaryn-ERP-Setup.exe     | com.solvaryn.erp     | %APPDATA%\Solvaryn\erp     |
| Solvaryn CRM     | Solvaryn-CRM-Setup.exe     | com.solvaryn.crm     | %APPDATA%\Solvaryn\crm     |
| Solvaryn RH      | Solvaryn-RH-Setup.exe      | com.solvaryn.hr      | %APPDATA%\Solvaryn\hr      |
| Solvaryn Finance | Solvaryn-Finance-Setup.exe | com.solvaryn.finance | %APPDATA%\Solvaryn\finance |
| Solvaryn Payroll | Solvaryn-Payroll-Setup.exe | com.solvaryn.payroll | %APPDATA%\Solvaryn\payroll |

Le nom, l'App ID et le dossier de données viennent de `products/<id>/manifest.json` (`productName`, `appId`, `dataDir`). Chaque édition a son propre dossier : installer plusieurs éditions sur un même poste ne mélange pas leurs données.

## Signature de code

Sans signature, Windows SmartScreen affiche « Éditeur inconnu ». Pour signer, fournir un certificat Authenticode (idéalement EV) via les variables standard d'electron-builder avant `npm run package` :

```powershell
$env:CSC_LINK="C:\chemin\certificat.pfx"
$env:CSC_KEY_PASSWORD="…"
```

## Mises à jour automatiques

Le module de mise à jour (electron-updater, fournisseur générique) n'est actif que dans l'application installée et seulement si une adresse **https** est renseignée dans **Paramètres › À propos › Serveur de mises à jour**.

Publier une version :

1. Augmenter `version` dans `package.json`.
2. `$env:SOLVARYN_UPDATE_URL="https://updates.example.com/erp/"; npm run package -- erp`
3. Copier sur le serveur, à cette adresse, l'installateur, son `.blockmap` et `latest.yml` depuis `release/erp/`.

Les postes vérifient une minute après le démarrage, téléchargent en arrière-plan et installent à la fermeture ou sur demande. electron-updater contrôle le SHA-512 indiqué dans `latest.yml` ; avec un certificat de code, la signature de l'éditeur est également contrôlée.

## Ce qui reste à fournir

| Élément | Statut |
| --- | --- |
| Certificat de signature de code | À acheter (Authenticode/EV). |
| Serveur de mises à jour | Hébergement HTTPS statique quelconque (S3, Nginx, CDN). |
| Synchronisation cloud | Interface locale prête (`sync_outbox`) ; aucun serveur. |
| Marketplace / vente en ligne | Contrat `marketplace/openapi.yaml` ; aucun serveur ni paiement. |
| Validation fiscale | Règles TVA, timbre, IRG et CNAS à faire valider par un expert-comptable. |
