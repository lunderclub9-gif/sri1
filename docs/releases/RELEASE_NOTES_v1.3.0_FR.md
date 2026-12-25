# REVÊTEMENT ERP — Version 1.3.0

## Stock multi-entrepôts
- Suivi des quantités disponibles et réservées par entrepôt.
- Transferts partiels et complets enregistrés atomiquement.
- Contrôle du stock disponible dans l'entrepôt source et refus des transferts excédentaires.
- Les mouvements et réceptions de bons de commande alimentent le suivi par entrepôt.
- Les mouvements d'entrée, sortie et réservation peuvent cibler un entrepôt précis; l'historique conserve le dépôt concerné.
- L'interface Windows/Web permet de créer un transfert, de choisir le dépôt source et de consulter l'historique des transferts.
- Les anciens soldes sont repris par une migration additive, sans suppression des données existantes.

## Achats et isolation des sociétés
- Contrôle serveur de l'appartenance du fournisseur, de l'article et du chantier à la société active lors de la création d'un bon de commande.
- Les modifications et suppressions de comptes, articles et bons de commande sont limitées à la société active.

## Banque et rapprochement
- Le solde comptable est recalculé à la date du relevé.
- Les opérations postérieures à la date du relevé ne sont pas intégrées au rapprochement historique.
- Le pointage vérifie que le mouvement appartient bien au compte sélectionné.

## TVA et fiscalité
- Suppression du taux TVA serveur appliqué silencieusement par défaut.
- Les nouveaux profils de société démarrent sans taux TVA présélectionné; les paramètres fiscaux déjà enregistrés dans les sociétés existantes sont conservés.
- Les formulaires Windows/Web et Android demandent une saisie explicite du taux en pourcentage.
- Le taux saisi doit être confirmé selon le régime fiscal et la date de l'opération par le comptable de l'entreprise.
- Les aperçus fiscaux restent des outils de gestion et ne constituent pas une validation DGI ni un avis fiscal.

## Android
- Sélection de l'entrepôt source lors d'un transfert et affichage des soldes disponibles par dépôt.
- Export PDF des pièces avec lignes détaillées, quantités, prix, TVA, totaux et pagination.
- Le PDF est un document opérationnel récapitulatif; il ne garantit pas à lui seul la conformité d'une facture officielle ni la présence de toutes les mentions légales obligatoires.

## Données et compatibilité
- Version Windows, serveur, Tauri et Android harmonisée : 1.3.0.
- Android applicationId conservé : `dz.revetement.companion`.
- Android versionCode : `130`.
- Migration de stock strictement additive; aucune suppression ni réinitialisation des données métier.

## Validation
Consulter les workflows GitHub Actions et les assets de la release pour les résultats réels des tests, builds, signatures et empreintes SHA-256. Les builds CI ne remplacent pas un test sur appareil Android physique ni une vérification métier sur les données réelles.
