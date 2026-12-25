import type { AuditEvent, DeviceSession, RoleKey, UserProfile } from '../types/domain';
import { ROLE_LABELS } from '../i18n/strings';

export type AuditCategoryKey = 'ALL' | 'AUTH' | 'USERS' | 'COMPANY' | 'BACKUPS' | 'OPERATIONS';

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  OWNER_CLAIMED: 'Activation du compte Propriétaire',
  LOGIN: 'Connexion réussie',
  LOGIN_SUCCESS: 'Connexion réussie',
  LOGIN_FAILED: 'Tentative de connexion échouée',
  LOGOUT: 'Déconnexion',
  PASSWORD_CHANGED: 'Changement de mot de passe',
  PASSWORD_RESET: 'Réinitialisation de mot de passe',
  USER_PASSWORD_RESET: 'Réinitialisation de mot de passe',
  USER_CREATED: 'Création de compte',
  USER_UPDATED: 'Modification de compte',
  USER_TOGGLED: 'Modification du statut de compte',
  USER_ACTIVATED: 'Réactivation de compte',
  USER_DISABLED: 'Suspension de compte',
  USER_DELETED: 'Suppression de compte',
  SESSION_REVOKED: 'Révocation d’appareil',
  COMPANY_UPDATED: 'Mise à jour société',
  ACTIVITY_CREATED: 'Nouvelle activité',
  ACTIVITY_UPDATED: 'Modification d’activité',
  ACTIVITY_DELETED: 'Suppression d’activité',
  APPROVAL_DECIDED: 'Décision d’approbation',
  PO_RECEIVED: 'Réception bon de commande',
  BACKUP_CREATED: 'Création de sauvegarde',
  AUTO_BACKUP_CREATED: 'Sauvegarde automatique créée',
  AUTO_BACKUP_FAILED: 'Échec de sauvegarde automatique',
  BACKUP_VERIFIED: 'Vérification de sauvegarde',
  BACKUP_DOWNLOADED: 'Téléchargement de sauvegarde',
  BACKUP_RESTORED: 'Restauration de sauvegarde',
  BACKUP_DELETED: 'Suppression de sauvegarde',
  NOTIFICATION_RULE_UPDATED: 'Règle d’alerte modifiée',
  SYNC_CONFLICT_RESOLVED: 'Conflit de synchronisation résolu',
};

export function classifyAuditAction(action: string): Exclude<AuditCategoryKey, 'ALL'> {
  const up = action.toUpperCase();
  if (up.includes('LOGIN') || up.includes('LOGOUT') || up.includes('PASSWORD') || up.includes('SESSION') || up.includes('OWNER')) {
    return 'AUTH';
  }
  if (up.startsWith('USER_')) return 'USERS';
  if (up.startsWith('COMPANY_') || up.startsWith('ACTIVITY_') || up.startsWith('NOTIFICATION_')) return 'COMPANY';
  if (up.includes('BACKUP')) return 'BACKUPS';
  return 'OPERATIONS';
}

export function formatRoleFr(role: string): string {
  const up = role.toUpperCase();
  if (up === 'SYSTEM') return 'Système';
  const key = up as RoleKey;
  return ROLE_LABELS.fr[key] || role;
}

export function filterAdminUsers(
  users: UserProfile[],
  query: string,
  roleFilter: 'ALL' | RoleKey,
  statusFilter: 'ALL' | 'ACTIVE' | 'SUSPENDED'
): UserProfile[] {
  const q = query.trim().toLowerCase();
  return users.filter((u) => {
    if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
    if (statusFilter === 'ACTIVE' && !u.isActive) return false;
    if (statusFilter === 'SUSPENDED' && u.isActive) return false;
    if (!q) return true;
    const roleFr = formatRoleFr(u.role).toLowerCase();
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.title || '').toLowerCase().includes(q) ||
      roleFr.includes(q)
    );
  });
}

export function filterAuditEvents(
  events: AuditEvent[],
  query: string,
  categoryFilter: AuditCategoryKey,
  roleFilter: 'ALL' | RoleKey
): AuditEvent[] {
  const q = query.trim().toLowerCase();
  return events.filter((ev) => {
    if (categoryFilter !== 'ALL' && classifyAuditAction(ev.action) !== categoryFilter) return false;
    if (roleFilter !== 'ALL' && ev.actorRole.toUpperCase() !== roleFilter) return false;
    if (!q) return true;
    const actionFr = (AUDIT_ACTION_LABELS[ev.action] || ev.action).toLowerCase();
    return (
      ev.summary.toLowerCase().includes(q) ||
      ev.actorName.toLowerCase().includes(q) ||
      formatRoleFr(ev.actorRole).toLowerCase().includes(q) ||
      actionFr.includes(q) ||
      ev.action.toLowerCase().includes(q)
    );
  });
}

export function filterDeviceSessions(
  sessions: DeviceSession[],
  query: string,
  statusFilter: 'ALL' | 'ACTIVE' | 'REVOKED',
  platformFilter: 'ALL' | 'WINDOWS_ERP' | 'ANDROID_COMPANION' | 'WEB'
): DeviceSession[] {
  const q = query.trim().toLowerCase();
  return sessions.filter((s) => {
    if (statusFilter === 'ACTIVE' && s.revokedAt) return false;
    if (statusFilter === 'REVOKED' && !s.revokedAt) return false;
    if (platformFilter !== 'ALL' && s.platform !== platformFilter) return false;
    if (!q) return true;
    return (
      s.deviceName.toLowerCase().includes(q) ||
      s.userName.toLowerCase().includes(q) ||
      s.platform.toLowerCase().includes(q)
    );
  });
}
