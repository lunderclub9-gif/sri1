# REVÊTEMENT ERP v1.2.2 — Guide d'installation

## Fichiers de publication

Téléchargez depuis la page GitHub Releases :
- `Revetement-Setup-1.2.2.exe` pour Windows 10/11 x64.
- `Revetement-Android-1.2.2.apk` pour Android 8.0 (API 26) ou supérieur.
- `SHA256SUMS.txt` pour vérifier les fichiers.
- Le présent guide pour les étapes d'installation.

## Vérifier les empreintes

Avant toute installation, comparez les empreintes SHA-256 locales à celles publiées dans `SHA256SUMS.txt`.

Sur Windows PowerShell :

```powershell
Get-FileHash ".\Revetement-Setup-1.2.2.exe" -Algorithm SHA256
Get-FileHash ".\Revetement-Android-1.2.2.apk" -Algorithm SHA256
```

N'installez pas un fichier dont l'empreinte ne correspond pas.

## Windows

1. Téléchargez `Revetement-Setup-1.2.2.exe`.
2. Vérifiez son empreinte SHA-256.
3. Exécutez l'installateur NSIS. L'installation est prévue pour l'utilisateur courant ; WebView2 est pris en charge par l'installateur.
4. Ouvrez REVÊTEMENT ERP. Le serveur central préconfiguré est `https://revetement-dz.shares.zrok.io`.
5. Testez la connexion puis connectez-vous avec votre compte professionnel habituel.

**Important :** le client Windows n'installe pas le serveur Node.js et ne contient pas les données de l'entreprise. Il se connecte au serveur central existant.

## Android

1. Téléchargez `Revetement-Android-1.2.2.apk`.
2. Vérifiez son empreinte SHA-256.
3. Ouvrez le fichier APK et autorisez temporairement l'installation depuis cette source si Android le demande.
4. Installez la mise à jour. Ne désinstallez pas l'ancienne application : le paquet `dz.revetement.companion` et le certificat de signature de production sont conservés.
5. Ouvrez REVÊTEMENT, connectez-vous avec votre compte et autorisez les notifications si Android le demande.

L'adresse du serveur par défaut est `https://revetement-dz.shares.zrok.io`. Une adresse déjà enregistrée sur l'appareil reste prioritaire.

## Serveur central et données existantes

Le serveur reste hébergé sur le PC Windows de l'entreprise. Il fonctionne avec SQLite locale et conserve les données métier dans `C:\RevetementData`. La publication des clients Windows et Android :
- ne réinstalle pas le serveur ;
- ne migre pas la base SQLite vers Supabase ;
- ne supprime ni ne remplace les sauvegardes ou les documents ;
- ne modifie pas la configuration zrok.

Pour l'accès depuis l'extérieur, le PC serveur doit rester allumé, connecté à Internet, et les tâches Windows du serveur et du superviseur zrok doivent fonctionner.

## Périmètre du compagnon Android

L'application Android fournit un accès mobile léger aux tâches, notes terrain, événements d'agenda et notifications selon les droits du compte. Pour tous les modules de l'ERP, ouvrez aussi l'adresse du serveur dans le navigateur Android et utilisez l'application web/PWA.

## Dépannage

- Si le test de connexion échoue, vérifiez que le serveur central répond sur `https://revetement-dz.shares.zrok.io/api/health`.
- Si l'accès distant échoue, vérifiez que le PC serveur est allumé et connecté à Internet et que le partage zrok fonctionne.
- Si une mise à jour Android est refusée, vérifiez que l'ancienne application n'a pas été désinstallée et que l'APK provient de la publication officielle.
- Ne partagez jamais votre mot de passe, les secrets de signature ou le fichier keystore.
