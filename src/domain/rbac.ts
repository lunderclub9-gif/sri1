import type { ModuleResource, PermissionAction, RoleKey } from '../types/domain';

type RoleMatrix = Record<RoleKey, Partial<Record<ModuleResource, PermissionAction[]>>>;

const ALL: PermissionAction[] = ['view', 'create', 'edit', 'delete', 'archive', 'approve', 'export', 'manage'];

/**
 * Authoritative RBAC matrix shared between backend middleware and frontend UI hints (Spec 6.1 & 6.2).
 * Always enforced on the server — hiding UI controls is never considered security.
 */
export const ROLE_PERMISSIONS: RoleMatrix = {
  OWNER: {
    dashboard: ALL,
    projects: ALL,
    crm: ALL,
    finance: ALL,
    stock: ALL,
    planning: ALL,
    hr: ALL,
    assets: ALL,
    documents: ALL,
    reports: ALL,
    admin: ALL,
    activities: ALL,
    approvals: ALL,
    notifications: ALL,
    notes: ALL,
    calendar: ALL,
    contracts: ALL,
  },
  ADMIN: {
    dashboard: ['view', 'export'],
    projects: ALL,
    crm: ALL,
    finance: ['view', 'create', 'edit', 'export'],
    stock: ALL,
    planning: ALL,
    hr: ALL,
    assets: ALL,
    documents: ALL,
    reports: ['view', 'export'],
    admin: ['view', 'create', 'edit', 'manage'],
    activities: ALL,
    approvals: ALL,
    notifications: ALL,
    notes: ALL,
    calendar: ALL,
    contracts: ALL,
  },
  MANAGER: {
    dashboard: ['view'],
    projects: ['view', 'create', 'edit', 'archive', 'export'],
    crm: ['view', 'create', 'edit', 'export'],
    finance: ['view', 'create', 'edit', 'export'],
    stock: ['view', 'create', 'edit'],
    planning: ['view', 'create', 'edit', 'archive'],
    hr: ['view'],
    assets: ['view', 'edit'],
    documents: ['view', 'create', 'edit', 'archive'],
    reports: ['view', 'export'],
    activities: ['view'],
    approvals: ['view', 'create', 'approve'],
    notifications: ['view', 'edit'],
    notes: ['view', 'create', 'edit', 'delete'],
    calendar: ['view', 'create', 'edit', 'delete'],
    contracts: ['view', 'create', 'edit', 'export'],
  },
  SUPERVISOR: {
    dashboard: ['view'],
    projects: ['view', 'edit'],
    crm: ['view'],
    stock: ['view', 'create'],
    planning: ['view', 'create', 'edit'],
    assets: ['view', 'edit'],
    documents: ['view', 'create'],
    activities: ['view'],
    approvals: ['view', 'create'],
    notifications: ['view', 'edit'],
    notes: ['view', 'create', 'edit'],
    calendar: ['view', 'create', 'edit'],
    contracts: ['view'],
  },
  ACCOUNTANT: {
    dashboard: ['view'],
    projects: ['view'],
    crm: ['view', 'create', 'edit', 'export'],
    finance: ['view', 'create', 'edit', 'approve', 'export'],
    stock: ['view'],
    documents: ['view', 'create', 'export'],
    reports: ['view', 'export'],
    activities: ['view'],
    approvals: ['view', 'approve'],
    notifications: ['view', 'edit'],
    notes: ['view', 'create', 'edit'],
    calendar: ['view'],
    contracts: ['view', 'create', 'edit', 'export'],
  },
  EMPLOYEE: {
    dashboard: ['view'],
    projects: ['view'],
    planning: ['view', 'edit'],
    documents: ['view'],
    activities: ['view'],
    notifications: ['view', 'edit'],
    notes: ['view', 'create', 'edit', 'delete'],
    calendar: ['view', 'create', 'edit'],
  },
};

export function hasPermission(
  role: RoleKey,
  resource: ModuleResource,
  action: PermissionAction = 'view'
): boolean {
  const perms = ROLE_PERMISSIONS[role]?.[resource];
  if (!perms) return false;
  return perms.includes(action);
}

export function canSeeCompanyFinancials(role: RoleKey): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'MANAGER' || role === 'ACCOUNTANT';
}

export function canAccessRestrictedHrDocs(role: RoleKey): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

export function canAccessDocumentLevel(role: RoleKey, accessLevel: string): boolean {
  const level = String(accessLevel || 'COMPANY').toUpperCase();
  if (level === 'RESTRICTED_HR') return canAccessRestrictedHrDocs(role);
  if (level === 'MANAGEMENT') return role !== 'EMPLOYEE';
  return true;
}
