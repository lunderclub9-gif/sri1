# REVÊTEMENT ERP — Notes de version v1.2.7

**Version :** 1.2.7  
**Android :** dz.revetement.companion, versionCode 127  
**Dépôt :** lunderclub9-gif/revatemnt

## Android — accès réel aux 12 modules

- Le répertoire Modules conserve les trois groupes : OPÉRATIONS & TERRAIN, GESTION & RESSOURCES, PILOTAGE & SYSTÈME.
- Les 12 cartes ouvrent désormais un écran fonctionnel.
- **Projets & Chantiers** reste accessible dans l'écran natif Android.
- **Notes terrain** dispose d'un écran natif : recherche, création, filtre partagé/privé et suppression avec confirmation. La création utilise la file hors ligne existante.
- Les dix autres modules s'ouvrent dans un WebView intégré et authentifié, directement sur le module demandé de l'ERP Web.
- La session Android est transmise au WebView avec un cookie HttpOnly, jamais dans les paramètres de l'URL.
- La navigation WebView est limitée à l'origine du serveur configuré ; les liens externes sont ouverts hors de la session intégrée.
- Prise en charge du sélecteur de fichiers, du retour Android, du rechargement et des états d'erreur/réessai.
- Les cookies du WebView sont supprimés à la déconnexion et à l'expiration de session.

## Web et Windows

- Répertoire ERP canonique organisé dans les trois groupes d'activité.
- Liens profonds via `?module=…&embed=android` pour ouvrir directement un module dans le WebView Android.
- Mode intégré sans navigation latérale ou pied de page redondants.
- Améliorations de lisibilité du thème clair/sombre et de l'affichage mobile : débordements de tableaux, retour visuel du menu et liens de connexion.

## Conservation et sécurité

- Conservation des règles métier, des API existantes et du contrôle d'accès RBAC côté serveur.
- Aucun changement de schéma SQLite ni migration destructive requis par cette livraison.
- Aucune suppression de données, de fichiers téléversés ou de paramètres serveur.

## Validation

Le workflow CI du commit d'intégration a validé avec succès :
- contrôles Web/Server, TypeScript, tests et build de production ;
- tests unitaires Android et build APK Debug de vérification ;
- installation propre, contrôles des dépendances natives, TypeScript et build de production Windows.

La publication de production doit encore construire et vérifier l'installateur Windows NSIS, l'APK Android signé avec le certificat approuvé et le paquet de mise à jour serveur. Le WebView intégré n'a pas été validé sur un appareil Android physique dans cette CI.
