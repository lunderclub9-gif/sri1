# Installation de REVÊTEMENT ERP 1.3.0

## Windows
1. Téléchargez `Revetement-Setup-1.3.0.exe` depuis les assets de la release GitHub officielle.
2. Fermez REVÊTEMENT avant la mise à jour.
3. Exécutez l'installateur et conservez le même compte Windows.
4. Lancez REVÊTEMENT depuis le menu Démarrer.
5. Vérifiez la connexion au serveur habituel et l'accès à vos sociétés.

## Android
1. Téléchargez `Revetement-Android-1.3.0.apk` depuis les assets de la release officielle.
2. Installez la mise à jour sur l'application existante; ne désinstallez pas l'ancienne application.
3. Si Android le demande, autorisez temporairement l'installation depuis la source utilisée.
4. Ouvrez l'application et vérifiez le serveur configuré, la société active et la synchronisation.

## Serveur
1. Effectuez une sauvegarde de la base SQLite, des fichiers téléversés, des documents et de la configuration.
2. Téléchargez `Revetement-Server-1.3.0.zip`.
3. Suivez le fichier `SERVER_UPDATE_FR.md` inclus dans l'archive.
4. Réutilisez la configuration existante; ne remplacez pas les secrets et ne supprimez pas le dossier de données.
5. Redémarrez le serveur et vérifiez son état de santé avant de reconnecter les clients.

## Vérification
- Vérifiez les empreintes SHA-256 fournies dans `SHA256SUMS.txt`.
- Vérifiez les données existantes, les pièces, les paiements, les documents et les utilisateurs.
- Testez un transfert partiel entre deux entrepôts sur un environnement de test avant toute opération réelle.
- Confirmez les taux TVA avec votre comptable avant de créer des documents fiscaux.
