# REVÊTEMENT ERP — Notes de version v1.2.3

**Date :** 23 décembre 2026  
**Version :** 1.2.3  
**Android :** `dz.revetement.companion`, versionCode `123`  
**Dépôt :** `lunderclub9-gif/revatemnt`

## Nouveautés et améliorations

### Estimation des travaux de revêtement
- Calculateur d'estimation basé sur la surface, la consommation par m², le nombre de couches et le taux de perte.
- Arrondi au nombre entier de seaux/fûts lorsque le conditionnement est renseigné.
- Estimation séparée des matériaux, de la main-d'œuvre, des équipements, du transport et des remises.
- Calculs monétaires effectués en centimes entiers. Les taux et prix doivent être configurés à partir des fiches produits et des tarifs de l'entreprise.

### Devis, facturation et protection financière
- Conversion d'un devis en facture ou en chantier brouillon.
- Protection contre la suppression d'un devis déjà converti.
- Refus des paiements sur un devis non converti ou une facture annulée, ainsi que des paiements supérieurs au solde restant.
- Numérotation des documents protégée contre les collisions lors de créations simultanées.

### Chantiers et coûts
- Nouvelle vue de rentabilité par chantier avec comparaison du devis, des montants facturés, des encaissements, des matériaux et des dépenses confirmées.
- Instantané du coût unitaire enregistré lors des nouveaux mouvements de stock afin que les changements ultérieurs du prix produit ne réécrivent pas leur coût historique.
- Séparation des dépenses approuvées/payées, en attente et rejetées.
- Les marges affichées excluent explicitement la main-d'œuvre tant qu'un coût horaire fiable et configuré n'est pas disponible.
- Lorsqu'un devis comporte plusieurs lignes en m², le système ne les additionne plus automatiquement pour déduire la surface physique du chantier. La surface reste à confirmer. Une seule ligne positive en m² peut préremplir la surface.

### Tableau de bord
- Filtres par jour, semaine, mois, trimestre et année, avec validation des dates calendaires.
- Les dépenses confirmées du tableau de bord et du graphique ne comprennent que les dépenses approuvées ou payées.
- Les dépenses en attente et rejetées restent visibles séparément.
- Le solde affiché correspond à l'écart entre facturation HT et dépenses validées HT ; ce n'est pas un bénéfice net. Il exclut la main-d'œuvre et les sorties de stock suivies séparément.

## Mise à jour du serveur requise

Cette version modifie l'API et les règles métier côté serveur. **Mettez le serveur central à jour avant d'installer les clients Windows et Android.**

La publication contient trois fichiers principaux :
- `Revetement-Server-1.2.3.zip` — bundle précompilé pour le serveur central ;
- `Revetement-Setup-1.2.3.exe` — client bureau Windows ;
- `Revetement-Android-1.2.3.apk` — compagnon Android signé.

Le paquet serveur ne contient ni base SQLite, ni données téléversées, ni `.env`, ni `node_modules`, ni secrets. La procédure détaillée est incluse dans `SERVER_UPDATE_FR.md`.

## Base de données et migration

Au premier démarrage du serveur v1.2.3, une migration additive ajoute la colonne nullable `stock_movements.unit_cost_minor` si elle est absente. Les lignes historiques ne sont pas réécrites ; celles qui n'ont pas d'instantané restent indiquées comme estimations dans la rentabilité. La base et les fichiers de l'entreprise ne sont pas supprimés ou réinitialisés.

Effectuez et vérifiez une sauvegarde de la base SQLite et des fichiers téléversés avant toute mise à jour serveur.

## Synchronisation et validation réelle

Les tests automatisés vérifient les principales routes, les règles métier, le build web/serveur et les tests Android. Ils ne remplacent pas le test final sur le PC serveur et les appareils réels : connexion locale/publique, opérations autorisées depuis Android, retour en ligne, absence de doublons et synchronisation Windows ↔ Android.

## Limites connues

- Les marges chantier ne comprennent pas la main-d'œuvre.
- Le solde Dashboard n'est pas un bénéfice net comptable ; il ne retranche que les dépenses validées HT et exclut les coûts de main-d'œuvre et les sorties de stock suivies séparément.
- Les mouvements de stock historiques sans coût unitaire enregistré utilisent une estimation à partir du coût produit actuel et sont signalés comme tels.
- L'installateur Windows n'est pas signé Authenticode ; SmartScreen peut afficher un avertissement. Vérifiez toujours les empreintes SHA-256.
- L'accès distant reste dépendant du PC serveur, de sa connexion Internet et du tunnel configuré.
