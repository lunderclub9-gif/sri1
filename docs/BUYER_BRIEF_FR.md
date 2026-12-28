# REVÊTEMENT ERP — Présentation produit et dossier de premier contact

**Version du dossier :** 29 décembre 2026  
**Version du logiciel examinée :** 1.4.3  
**Dépôt technique :** https://github.com/lunderclub9-gif/sri1  
**Statut :** dossier de présentation préliminaire — les validations commerciales et opérationnelles restent à compléter.

## En bref

REVÊTEMENT ERP est un logiciel de gestion vertical destiné aux entreprises de traitement de surface, peinture et revêtements industriels. Il vise à regrouper les opérations quotidiennes d'une entreprise — chantiers, clients, devis et factures, achats et stocks, planning, personnel, équipements, documents et suivi de gestion — dans un environnement cohérent.

Le produit est conçu autour d'un serveur central et de plusieurs interfaces : application bureau Windows, compagnon Android natif et interface web installable (PWA).

## Secteurs et usages visés

- Peinture industrielle et bâtiment.
- Sablage, ponçage et préparation de surfaces.
- Résine, époxy et revêtements de protection.
- Ateliers et entreprises gérant plusieurs activités, chantiers, équipes et équipements.

## Périmètre fonctionnel déclaré dans le dépôt

| Domaine | Fonctions couvertes |
|---|---|
| Pilotage | Tableau de bord, indicateurs et alertes |
| Chantiers | Projets, phases, progression, journaux de travaux |
| Relations commerciales | Clients, fournisseurs, contrats et documents liés |
| Finance | Devis, factures, paiements partiels, dépenses et comptes |
| Stocks | Articles, seuils, mouvements et achats |
| Organisation | Planning, tâches, agenda et rappels |
| Ressources humaines | Employés, contrats, congés et documents RH restreints |
| Parc | Véhicules, équipements et maintenance |
| Documents | Classement, recherche, aperçu, versions et archivage |
| Administration | Utilisateurs, rôles, appareils, journal d'audit et sauvegardes |
| Analyse | Rapports et exports CSV / Excel |

Le périmètre exact de chaque interface n'est pas identique : l'application Android est un compagnon mobile avec un ensemble de fonctions défini, et ne doit pas être présentée comme une copie intégrale de l'application Windows.

## Architecture technique

- Frontend : React 19, TypeScript, Vite 8 et Tailwind CSS v4.
- API : Express 4 sur Node.js 22+.
- Données : SQLite via le module natif `node:sqlite` dans le mode actuel par défaut.
- Windows : Tauri v2 / NSIS.
- Android : Kotlin et Jetpack Compose.
- Web : PWA installable.
- Tests : tests automatisés Node/TypeScript et tests Android Gradle via GitHub Actions.

Les migrations Supabase présentes dans le dépôt constituent une voie de migration préparée. Elles ne prouvent pas qu'une infrastructure Supabase est actuellement déployée ou exploitée.

## Sécurité et exploitation — éléments à examiner

Le dépôt contient des mécanismes d'authentification, de contrôle d'accès côté serveur, de validation des entrées, de journalisation et de sauvegarde. Leur efficacité doit être confirmée par une revue de sécurité indépendante et des essais opérationnels. La présence du code ne vaut pas certification.

Le mode documenté actuel repose sur un serveur central avec base SQLite et fichiers téléversés. Pour une exploitation multi-client, un acquéreur devra valider l'isolation des entreprises, le dimensionnement, la disponibilité, les sauvegardes, la restauration et l'architecture réseau avant de commercialiser le service à grande échelle.

## Ce qui est vérifié / ce qui ne l'est pas

**Éléments vérifiables dans le dépôt :**
- Le code source et les workflows de construction sont présents.
- Les versions de l'application sont configurées en 1.4.3 ; Android utilise le versionCode 143.
- La CI de la branche de préparation a exécuté avec succès les contrôles Web/Server, les tests, le lint, le build et l'audit npm au moment du relevé.
- Les vérifications Windows et Android complémentaires sont suivies dans GitHub Actions et doivent être lues dans leur état final.

**À ne pas considérer comme acquis :**
- Une installation validée chez un client indépendant.
- Une disponibilité de service mesurée ou un SLA.
- Des revenus, clients payants, références ou taux de rétention.
- Une certification de sécurité ou de conformité.
- Une infrastructure SaaS multi-tenant prête à l'échelle.
- La disponibilité publique des installateurs v1.4.3 tant que les artefacts et leurs empreintes ne sont pas contrôlés dans la page Releases.

Aucun chiffre de ventes, client, revenu ou performance commerciale n'est avancé dans ce dossier.

## Profil de partenaire ou d'acquéreur recherché

REVÊTEMENT peut intéresser :
- un éditeur ERP / logiciel de gestion pour PME ;
- un intégrateur spécialisé dans le BTP, la maintenance ou l'industrie ;
- une société de services numériques disposant d'une équipe produit et support ;
- un acteur souhaitant acquérir une base logicielle verticale puis l'industrialiser.

Un partenaire opérationnel devrait pouvoir prendre en charge l'hébergement, le support, les mises à jour, la sécurité, la commercialisation et les engagements contractuels envers les clients.

## Scénario de démonstration recommandé

1. Présenter le tableau de bord et les alertes.
2. Créer ou ouvrir un chantier et montrer ses phases et son suivi.
3. Ouvrir la fiche d'un client et ses documents.
4. Présenter un devis ou une facture de démonstration clairement marqués comme données fictives.
5. Montrer le stock, un seuil d'alerte et un mouvement de démonstration.
6. Montrer le planning et une tâche.
7. Présenter les rapports et exports.
8. Terminer par les rôles, l'audit et les sauvegardes.
9. Montrer le compagnon Android uniquement après vérification sur un appareil réel.

Utiliser exclusivement un environnement de démonstration et des données fictives. Ne jamais montrer de comptes, documents, secrets ou données d'une entreprise réelle.

## Proposition de discussion

Le propriétaire du projet souhaite étudier une cession des droits ou un partenariat de reprise à un acteur capable d'assurer l'exploitation et le développement commercial. La structure juridique de la transaction, le périmètre exact des droits transférables, les composants tiers, les garanties et la transition technique restent à définir avec les parties.

**Contact et modalités de discussion :** à compléter avant diffusion externe.
