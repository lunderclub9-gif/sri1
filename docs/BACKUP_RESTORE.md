# Procédure de Sauvegarde et Restauration

## Ce qui est inclus dans chaque sauvegarde
Chaque sauvegarde couvre désormais **l’ensemble des données critiques** :
1. La base SQLite transactionnelle (`node:sqlite` `backup()` en ligne, cohérente même en cours d’utilisation).
2. Une copie miroir de tous les fichiers téléversés (`data/uploads/` → `data/backups/<nom>.files/`).
3. Un manifeste d’intégrité (`<nom>.manifest.json`) contenant l’empreinte **SHA-256** de chaque fichier joint.

## Création et vérification
1. Ouvrir **Administration → Sauvegardes**.
2. Cliquer sur **Créer une sauvegarde** : le serveur génère le fichier `.sqlite`, le dossier miroir `.files/` et le manifeste, puis journalise la taille, le nombre de fichiers joints et l’empreinte **SHA-256**.
3. Cliquer sur **Vérifier l’intégrité** : le serveur contrôle l’empreinte de la base, exécute `PRAGMA integrity_check;`, compte les tables/chantiers **et** vérifie la présence et l’empreinte SHA-256 de chaque fichier joint dans le manifeste.

## Restauration sécurisée
1. Cliquer sur **Restaurer** sur une sauvegarde vérifiée.
2. Le serveur valide d’abord son intégrité complète (refus immédiat en cas d’anomalie).
3. Avant d’écraser les données actives, il crée automatiquement un instantané de sécurité `pre_restore_*.sqlite` (base + fichiers joints).
4. Il ferme proprement la base active, nettoie les fichiers `-wal`/`-shm`, restaure la base et les fichiers joints, puis rouvre la connexion.

## Suppression contrôlée & copie externe
- Le serveur interdit la suppression de la **dernière sauvegarde restante**.
- **Recommandation** : exécuter régulièrement `deploy/windows/backup-offsite.ps1` pour copier `data/backups` vers un disque externe chiffré, un partage réseau ou un stockage hors site.
