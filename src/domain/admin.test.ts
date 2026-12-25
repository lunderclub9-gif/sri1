import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyAuditAction,
  filterAdminUsers,
  filterAuditEvents,
  filterDeviceSessions,
  formatRoleFr,
} from './admin';
import type { AuditEvent, DeviceSession, UserProfile } from '../types/domain';

describe('admin domain helpers', () => {
  it('classifies audit actions into the expected groups', () => {
    assert.equal(classifyAuditAction('LOGIN_SUCCESS'), 'AUTH');
    assert.equal(classifyAuditAction('SESSION_REVOKED'), 'AUTH');
    assert.equal(classifyAuditAction('OWNER_CLAIMED'), 'AUTH');
    assert.equal(classifyAuditAction('USER_CREATED'), 'USERS');
    assert.equal(classifyAuditAction('USER_UPDATED'), 'USERS');
    assert.equal(classifyAuditAction('USER_DELETED'), 'USERS');
    assert.equal(classifyAuditAction('COMPANY_UPDATED'), 'COMPANY');
    assert.equal(classifyAuditAction('ACTIVITY_CREATED'), 'COMPANY');
    assert.equal(classifyAuditAction('BACKUP_CREATED'), 'BACKUPS');
    assert.equal(classifyAuditAction('AUTO_BACKUP_CREATED'), 'BACKUPS');
    assert.equal(classifyAuditAction('BACKUP_RESTORED'), 'BACKUPS');
    assert.equal(classifyAuditAction('APPROVAL_DECIDED'), 'OPERATIONS');
    assert.equal(classifyAuditAction('PO_RECEIVED'), 'OPERATIONS');
  });

  it('formats roles in French', () => {
    assert.ok(formatRoleFr('OWNER').length > 0);
    assert.ok(formatRoleFr('ACCOUNTANT').length > 0);
    assert.equal(formatRoleFr('SYSTEM'), 'Système');
    assert.equal(formatRoleFr('CUSTOM_UNKNOWN'), 'CUSTOM_UNKNOWN');
  });

  it('filters users by search query, role, and status', () => {
    const users: UserProfile[] = [
      {
        id: '1',
        fullName: 'Karim Benali',
        email: 'karim@rev.dz',
        role: 'OWNER',
        title: 'Directeur Général',
        phone: '0550',
        avatarInitials: 'KB',
        isActive: true,
        lastLoginAt: null,
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: '2',
        fullName: 'Samira Haddad',
        email: 'samira@rev.dz',
        role: 'ACCOUNTANT',
        title: 'Responsable finance',
        phone: '0551',
        avatarInitials: 'SH',
        isActive: false,
        lastLoginAt: null,
        createdAt: '2026-01-02T00:00:00Z',
      },
      {
        id: '3',
        fullName: 'Yacine Toumi',
        email: 'yacine@rev.dz',
        role: 'SUPERVISOR',
        title: 'Chef de chantier résine',
        phone: '0552',
        avatarInitials: 'YT',
        isActive: true,
        lastLoginAt: null,
        createdAt: '2026-01-03T00:00:00Z',
      },
    ];

    assert.equal(filterAdminUsers(users, '', 'ALL', 'ALL').length, 3);
    assert.equal(filterAdminUsers(users, '', 'ALL', 'ACTIVE').length, 2);
    assert.deepEqual(
      filterAdminUsers(users, '', 'ALL', 'SUSPENDED').map((u) => u.id),
      ['2']
    );
    assert.deepEqual(
      filterAdminUsers(users, '', 'SUPERVISOR', 'ALL').map((u) => u.id),
      ['3']
    );
    assert.deepEqual(
      filterAdminUsers(users, 'résine', 'ALL', 'ALL').map((u) => u.id),
      ['3']
    );
    assert.deepEqual(
      filterAdminUsers(users, 'samira@rev.dz', 'ALL', 'ALL').map((u) => u.id),
      ['2']
    );
  });

  it('filters audit events by category, role, and French label query', () => {
    const events: AuditEvent[] = [
      {
        id: 'a1',
        actorName: 'Karim Benali',
        actorRole: 'OWNER',
        action: 'USER_UPDATED',
        entityType: 'user',
        entityId: 'u2',
        summary: 'Modification du compte Samira.',
        createdAt: '2026-01-10T10:00:00Z',
      },
      {
        id: 'a2',
        actorName: 'Nadia Amrani',
        actorRole: 'ADMIN',
        action: 'BACKUP_CREATED',
        entityType: 'backup',
        entityId: 'b1',
        summary: 'Sauvegarde manuelle réussie.',
        createdAt: '2026-01-10T11:00:00Z',
      },
      {
        id: 'a3',
        actorName: 'Karim Benali',
        actorRole: 'OWNER',
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        entityId: 's1',
        summary: 'Mot de passe incorrect.',
        createdAt: '2026-01-10T12:00:00Z',
      },
    ];

    assert.equal(filterAuditEvents(events, '', 'USERS', 'ALL').length, 1);
    assert.equal(filterAuditEvents(events, '', 'BACKUPS', 'ADMIN').length, 1);
    assert.equal(filterAuditEvents(events, '', 'BACKUPS', 'OWNER').length, 0);
    assert.deepEqual(
      filterAuditEvents(events, 'échouée', 'ALL', 'ALL').map((e) => e.id),
      ['a3']
    );
    assert.deepEqual(
      filterAuditEvents(events, 'nadia', 'ALL', 'ALL').map((e) => e.id),
      ['a2']
    );
  });

  it('filters device sessions by status, platform, and search query', () => {
    const sessions: DeviceSession[] = [
      {
        id: 's1',
        userId: '1',
        userName: 'Karim Benali',
        deviceName: 'PC Bureau Direction',
        platform: 'WINDOWS_ERP',
        ipAddress: '127.0.0.1',
        createdAt: '2026-01-01T08:00:00Z',
        lastActiveAt: '2026-01-01T09:00:00Z',
        revokedAt: null,
        isCurrent: true,
      },
      {
        id: 's2',
        userId: '2',
        userName: 'Yacine Toumi',
        deviceName: 'Galaxy S24 Chantier',
        platform: 'ANDROID_COMPANION',
        ipAddress: '10.0.0.5',
        createdAt: '2026-01-01T08:00:00Z',
        lastActiveAt: '2026-01-01T08:30:00Z',
        revokedAt: '2026-01-01T09:10:00Z',
        isCurrent: false,
      },
    ];

    assert.deepEqual(
      filterDeviceSessions(sessions, '', 'ACTIVE', 'ALL').map((s) => s.id),
      ['s1']
    );
    assert.deepEqual(
      filterDeviceSessions(sessions, '', 'REVOKED', 'ANDROID_COMPANION').map((s) => s.id),
      ['s2']
    );
    assert.deepEqual(
      filterDeviceSessions(sessions, 'galaxy', 'ALL', 'ALL').map((s) => s.id),
      ['s2']
    );
    assert.equal(filterDeviceSessions(sessions, 'galaxy', 'ACTIVE', 'ALL').length, 0);
  });
});
