# REVÊTEMENT ERP v1.2.4 — Guide d'installation et de mise à jour

## Fichiers de la publication

Téléchargez depuis la page GitHub Releases :

- `Revetement-Server-1.2.4.zip` — mise à jour du serveur central Windows (administrateur du serveur).
- `Revetement-Setup-1.2.4.exe` — client de bureau Windows 10/11 x64.
- `Revetement-Android-1.2.4.apk` — compagnon Android 8.0 (API 26) ou supérieur.
- `SHA256SUMS.txt` — empreintes des fichiers publiés.
- `SERVER_UPDATE_FR.md` — procédure détaillée de mise à jour du serveur.
- Le présent guide.

## Vérifier les empreintes

Avant toute installation, comparez les empreintes SHA-256 locales à celles publiées dans `SHA256SUMS.txt`.

Sur Windows PowerShell :

```powershell
Get-FileHash ".\Revetement-Server-1.2.4.zip" -Algorithm SHA256
Get-FileHash ".\Revetement-Setup-1.2.4.exe" -Algorithm SHA256
Get-FileHash ".\Revetement-Android-1.2.4.apk" -Algorithm SHA256
```

N'installez pas un fichier dont l'empreinte ne correspond pas.

## Ordre de mise à jour recommandé

**1. Serveur central (obligatoire avant les clients)**

Le serveur est un composant distinct des applications Windows et Android. Sur le PC serveur, suivez intégralement `SERVER_UPDATE_FR.md` :
- sauvegardez la base SQLite et les fichiers téléversés ;
- arrêtez la tâche `RevetementERPServer` ;
- remplacez le dossier `dist` et les fichiers de manifeste/script inclus dans le paquet ;
- conservez le fichier `.env`, le dossier de données, les uploads, les sauvegardes et `node_modules` ;
- redémarrez et vérifiez `http://127.0.0.1:3000/api/health`, puis l'accès public.

La mise à jour du serveur ajoute au premier démarrage une colonne SQLite nullable pour mémoriser le coût unitaire des nouveaux mouvements de stock. La migration est additive et ne réinitialise pas les données. Les mouvements anciens sans instantané restent signalés comme estimations.

**2. Client Windows**

1. Téléchargez `Revetement-Setup-1.2.4.exe`.
2. Vérifiez son empreinte SHA-256.
3. Exécutez l'installateur NSIS. L'installation est prévue pour l'utilisateur courant.
4. Ouvrez REVÊTEMENT ERP et testez la connexion au serveur central.

Le client Windows est une interface de bureau connectée. Il n'installe pas le serveur Node.js et ne contient pas les données de l'entreprise.

**3. Android**

1. Téléchargez `Revetement-Android-1.2.4.apk`.
2. Vérifiez son empreinte SHA-256.
3. Ouvrez l'APK et autorisez temporairement l'installation depuis cette source si Android le demande.
4. Installez la mise à jour **sans désinstaller l'ancienne application**. L'identifiant `dz.revetement.companion` et le certificat de signature de production sont conservés.
5. Ouvrez REVÊTEMENT et connectez-vous avec votre compte habituel.

L'adresse publique observée du serveur est `https://revetement-dz.shares.zrok.io`. Une adresse déjà enregistrée sur l'appareil peut rester prioritaire.

## Données et configuration serveur

Le serveur continue d'utiliser SQLite locale et le répertoire de données défini par `REVETEMENT_DATA_DIR` dans le fichier `.env` local. La publication des clients ne doit jamais :
- supprimer ou remplacer la base SQLite ;
- supprimer les uploads ou les sauvegardes ;
- remplacer le fichier `.env` ;
- modifier les secrets ou le certificat de signature ;
- modifier la configuration zrok sans procédure séparée.

Le PC serveur doit rester allumé et connecté à Internet pour l'accès distant. Le tunnel zrok et le processus Node.js sont deux composants séparés.

## Périmètre des clients

Windows reste l'environnement complet de gestion. Android est un compagnon léger pour les opérations terrain autorisées, les notes, les tâches, l'agenda, les notifications et la synchronisation prévue par les droits du compte. Pour tous les modules ERP disponibles en web, le navigateur Android peut également accéder à l'interface web/PWA.

## Dépannage

- Si l'API locale échoue, vérifiez la tâche `RevetementERPServer`, son journal et `http://127.0.0.1:3000/api/health`.
- Si l'API locale répond mais que l'accès distant échoue, vérifiez le partage zrok et la connexion Internet du PC serveur.
- Si la mise à jour Android est refusée, vérifiez que l'ancienne application n'a pas été désinstallée et que le fichier provient de la publication officielle.
- Ne partagez jamais les mots de passe, le fichier `.env`, les secrets GitHub ou le keystore Android.
