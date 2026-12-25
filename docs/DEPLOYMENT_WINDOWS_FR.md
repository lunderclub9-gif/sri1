# Guide de Déploiement Sécurisé & Accès Distant HTTPS — Windows 11 (Intel N100 / 4 Go RAM)

Ce guide explique comment rendre **REVÊTEMENT ERP** accessible depuis n'importe où (Wi-Fi externe et réseaux mobiles 4G/5G) depuis le PC Windows 11 de l'entreprise, **sans VPN client**, sans Docker et sans hébergement payant.

---

## 1. Architecture HTTPS recommandée

```text
  Employés (Windows Tauri / Android 4G-5G / Wi-Fi)
                        │
                        │ HTTPS public (TCP 443)
                        ▼
        [ Routeur / Box Internet entreprise ]
           (Redirection TCP 443 -> IP LAN PC)
           (TCP 80 optionnel pour challenge ACME)
                        │
                        ▼
     [ PC Windows 11 — Pare-feu Windows ]
     Autorise UNIQUEMENT TCP 443 (et 80 si ACME)
                        │
                        ▼
      [ Caddy pour Windows — Reverse proxy ]
       • Certificat TLS public (Let's Encrypt / ZeroSSL)
       • Compression zstd/gzip (économie upload ADSL)
       • Transmet X-Forwarded-For / Proto / Host
                        │
                        │ HTTP local uniquement (127.0.0.1:3000)
                        ▼
      [ Node.js 22 — REVÊTEMENT ERP (dist/server.mjs) ]
       • REVETEMENT_HOST=127.0.0.1 (non exposé sur le réseau)
       • REVETEMENT_TRUST_PROXY=loopback
       • SQLite + pièces jointes dans C:\RevetementData
```

### Séparation stricte des ports
| Port | Rôle | Exposition |
|---|---|---|
| `TCP 443` | HTTPS public (Caddy uniquement) | Public (après tests locaux) |
| `TCP 80` | Validation certificat HTTP-01 / redirection HTTPS | Public uniquement si ACME HTTP-01 |
| `TCP 3000` | Backend Node.js (`127.0.0.1`) | **Interne uniquement — NE JAMAIS exposer** |
| `TCP 3389` (RDP), `445` (SMB), `21` (FTP), DB | Administration / fichiers | **NE JAMAIS exposer sur Internet** |

> **Règle de sécurité absolue :** n'activez jamais la **DMZ** sur le routeur.

---

## 2. Prérequis et installation du backend

- Windows 11 (64 bits), Intel N100 ou équivalent, 4 Go RAM
- **Node.js 22 LTS** installé (`node -v` → `v22.x`)
- **IP LAN statique** (ou bail DHCP réservé dans le routeur) pour le PC serveur (ex. `192.168.1.50`)

Ouvrir PowerShell **en tant qu'administrateur** à la racine du projet :

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\deploy\windows\install-server.ps1 -Port 3000 -DataDir "C:\RevetementData" -AllowedOrigins "https://erp.votre-domaine.exemple"
```

Le script :
1. Vérifie Node.js 22 et compile (`npm ci && npm run build`).
2. Crée `C:\RevetementData` (`backups`, `uploads`, `logs`).
3. Génère `.env` (secret de session aléatoire non affiché) avec :
   - `REVETEMENT_HOST=127.0.0.1`
   - `REVETEMENT_TRUST_PROXY=loopback`
   - `REVETEMENT_COOKIE_SAMESITE=lax`
4. Ne crée **aucune** ouverture de pare-feu pour le port `3000`.
5. Enregistre la tâche planifiée **RevetementERPServer** (démarrage automatique + relance).

Vérifier localement :
```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health
```

> *Option LAN uniquement (sans Caddy, sans accès Internet) :* relancer avec `-AllowLanHttp` (ouvre TCP 3000 sur le profil réseau `Private` uniquement).

---

## 3. Nom de domaine, DDNS gratuit et certificat TLS (points réalistes)

Les clients **Android** et **Windows Tauri** exigent un **certificat HTTPS publiquement reconnu** pour l'accès Internet.

### Évaluation réaliste des options gratuites
1. **DDNS gratuit (DuckDNS, Dynu, No-IP)** :
   - Fournit un sous-domaine (ex. `monentreprise.duckdns.org`) mis à jour automatiquement quand l'IP publique ADSL change.
   - **Attention — limite critique :** un nom DDNS gratuit **ne garantit PAS** à lui seul qu'un certificat HTTPS public fonctionnera. Vérifiez impérativement :
     - Votre FAI ne vous place **pas derrière un CGNAT** (comparez l'IP WAN affichée dans le routeur avec l'IP vue sur Internet).
     - Les ports entrants **TCP 80 et/ou 443 ne sont pas bloqués** par le FAI.
     - Pour **No-IP gratuit**, la confirmation manuelle tous les 30 jours est requise.
2. **Mise à jour IP automatique (DDNS)** :
   - Configurez le client DDNS directement dans le **routeur** s'il le supporte, ou via une tâche planifiée Windows légère exécutant un simple appel HTTPS `curl.exe` toutes les 10 minutes (presque 0 Mo de RAM).
3. **Si le FAI utilise le CGNAT ou bloque les ports 80/443** :
   - La redirection de port classique ne fonctionnera pas. Alternatives possibles : demander une IP publique dédiée au FAI, ou utiliser un reverse tunnel HTTPS sortant (hors périmètre local pur — nécessite un compte tiers).

---

## 4. Installation de Caddy pour Windows

1. Télécharger le binaire officiel unique `caddy.exe` (Windows amd64) depuis [caddyserver.com/download](https://caddyserver.com/download) et le placer dans `C:\Caddy\caddy.exe` (empreinte mémoire typique : ~20–40 Mo RAM).
2. Copier `deploy\windows\Caddyfile` vers `C:\Caddy\Caddyfile` et remplacer `erp.votre-domaine.exemple` par votre vrai nom de domaine / DDNS.
3. Tester la syntaxe :
   ```powershell
   C:\Caddy\caddy.exe validate --config C:\Caddy\Caddyfile
   ```
4. Enregistrer Caddy en tâche planifiée Windows au démarrage (compte `SYSTEM`, relance auto) :
   ```powershell
   $action = New-ScheduledTaskAction -Execute "C:\Caddy\caddy.exe" -Argument "run --config C:\Caddy\Caddyfile --adapter caddyfile" -WorkingDirectory "C:\Caddy"
   $trigger = New-ScheduledTaskTrigger -AtStartup
   $settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0)
   $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
   Register-ScheduledTask -TaskName "RevetementCaddyHTTPS" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force
   ```

---

## 5. Pare-feu Windows & redirection de port routeur

**Ne modifiez le routeur qu'après validation locale des tests (`npm test`, `npm run build`, `caddy validate`).**

### Pare-feu Windows (PowerShell Admin)
```powershell
New-NetFirewallRule -DisplayName "REVETEMENT Caddy HTTPS (TCP 443)" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow -Profile Any
# Uniquement si validation Let's Encrypt HTTP-01 :
New-NetFirewallRule -DisplayName "REVETEMENT Caddy ACME (TCP 80)" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow -Profile Any
```

### Routeur / Box Internet (manuel)
- Réserver l'IP LAN du PC serveur (ex. `192.168.1.50`).
- Créer uniquement la redirection **TCP 443 → 192.168.1.50:443** (et **TCP 80 → 192.168.1.50:80** si challenge HTTP-01).
- Vérifier que **DMZ est désactivée**, et qu'aucune règle n'expose `3000`, `3389`, `445` ou `21`.

---

## 6. Vérification depuis l'extérieur (obligatoire)

Depuis un smartphone en **4G/5G (Wi-Fi désactivé)** :
1. Ouvrir `https://erp.votre-domaine.exemple/api/health` → doit répondre `{"status":"ok","service":"revetement-erp",...}` avec cadenas TLS valide.
2. Configurer l'application **Android** sur `https://erp.votre-domaine.exemple`, se connecter, fermer complètement l'application, puis la rouvrir → la session chiffrée doit se restaurer.
3. Configurer le client **Windows Tauri** sur `https://erp.votre-domaine.exemple`, se connecter, fermer et rouvrir → le cookie `HttpOnly; Secure; SameSite=Lax` doit restaurer la session.
4. Tester la **déconnexion** puis la reconnexion sur les deux appareils.

---

## 7. Performance (4 Go RAM / Intel N100) & bande passante ADSL

- Empreinte estimée au repos : Node.js + SQLite (`~80–160 Mo RAM`) + Caddy (`~20–40 Mo RAM`) → total **`~100–200 Mo RAM`**.
- Assets statiques compilés servis avec `Cache-Control: public, max-age=604800, immutable` (rechargement minimal sur liaison ADSL).
- Compression `zstd`/`gzip` activée côté Caddy pour les réponses JSON et JS/CSS.
- Journal Caddy rotatif limité (`5 Mo × 3` fichiers).
- Désactiver la mise en veille Windows sur secteur (`Paramètres → Système → Alimentation`).

---

## 8. Sauvegardes, récupération et redémarrage

Planifier `deploy\windows\backup-offsite.ps1` chaque jour vers un support externe :
```powershell
.\deploy\windows\backup-offsite.ps1 -SourceDir "C:\RevetementData\backups" -DestinationDir "D:\Backups\Revetement"
```

Après un redémarrage du PC serveur :
1. Vérifier les deux tâches planifiées : `RevetementERPServer` et `RevetementCaddyHTTPS`.
2. Vérifier `http://127.0.0.1:3000/api/health`.
3. Vérifier `https://erp.votre-domaine.exemple/api/health` depuis un réseau externe (4G/5G).
4. En cas d'incident, consulter `C:\RevetementData\logs\server.log` et `caddy-access.log`.
