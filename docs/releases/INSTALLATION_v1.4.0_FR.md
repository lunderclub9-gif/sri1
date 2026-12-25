# Installation de REVÊTEMENT ERP 1.4.0

## Windows
1. Téléchargez `Revetement-Setup-1.4.0.exe` depuis les assets de la release GitHub officielle.
2. Fermez REVÊTEMENT avant la mise à jour.
3. Exécutez l'installateur sans désinstaller l'ancienne version.
4. Conservez le même compte Windows et lancez REVÊTEMENT depuis le menu Démarrer.
5. Vérifiez la connexion au serveur habituel et l'accès à vos sociétés.

## Android
1. Téléchargez `Revetement-Android-1.4.0.apk` depuis les assets de la release officielle.
2. Installez la mise à jour directement sur l'application existante; ne désinstallez pas l'ancienne application.
3. Si Android le demande, autorisez temporairement l'installation depuis la source utilisée.
4. Autorisez les notifications dans les paramètres Android et dans les réglages de l'application.
5. Ouvrez l'application et vérifiez le serveur configuré, la société active, la synchronisation et la réception d'une notification de test.

## Serveur
Cette version conserve le protocole serveur existant. Mettez à jour le serveur uniquement si les notes de publication indiquent explicitement un changement serveur.
1. Effectuez une sauvegarde de la base SQLite, des fichiers téléversés et de la configuration.
2. Réutilisez la configuration et les secrets existants.
3. Ne supprimez pas le dossier de données et ne réinitialisez pas la base.

## Vérification
- Vérifiez les empreintes SHA-256 fournies dans `SHA256SUMS.txt`.
- Testez les sélecteurs de date et d'heure dans les contrats, l'agenda et la maintenance des équipements.
- Testez les notifications avec autorisation accordée, refusée puis accordée, application en arrière-plan et après redémarrage.
- Les notifications métier distantes nécessitent que le serveur soit disponible et que les tâches Android en arrière-plan puissent s'exécuter. Les restrictions d'économie d'énergie du fabricant peuvent retarder leur livraison.
