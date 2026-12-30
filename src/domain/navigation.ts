import type { ModuleResource, RoleKey } from '../types/domain';
import { hasPermission } from './rbac';

export type AppNavModule =
  | 'dashboard'
  | 'notifications'
  | 'projects'
  | 'planning'
  | 'crm'
  | 'contracts'
  | 'finance'
  | 'stock'
  | 'hr'
  | 'assets'
  | 'documents'
  | 'reports'
  | 'admin';

export type AdminDeepLinkTab =
  | 'company'
  | 'commercial'
  | 'approvals'
  | 'activities'
  | 'devices'
  | 'users'
  | 'backups'
  | 'audit'
  | 'docs'
  | 'diagnostics';

export type ErpModuleGroupId = 'operations' | 'resources' | 'system';

export interface ErpDirectoryItem {
  id: string;
  label: string;
  description: string;
  group: ErpModuleGroupId;
  target: AppNavModule;
  adminTab?: AdminDeepLinkTab;
  planningTab?: 'list' | 'kanban' | 'calendar';
  permissionResource: ModuleResource;
  androidMode: 'native' | 'web';
}

export interface ErpModuleGroup {
  id: ErpModuleGroupId;
  label: string;
}

export const ERP_MODULE_GROUPS: ReadonlyArray<ErpModuleGroup> = [
  { id: 'operations', label: 'OPÉRATIONS & TERRAIN' },
  { id: 'resources', label: 'GESTION & RESSOURCES' },
  { id: 'system', label: 'PILOTAGE & SYSTÈME' },
];

export type EnterpriseGroupId =
  | 'dashboard'
  | 'finance'
  | 'commercial'
  | 'operations'
  | 'hr'
  | 'analytics'
  | 'documents'
  | 'security';

export interface EnterpriseNavGroup {
  id: EnterpriseGroupId;
  label: string;
  items: Array<{
    id: string;
    label: string;
    target: AppNavModule;
    adminTab?: AdminDeepLinkTab;
    financeTab?: 'invoices' | 'payments' | 'expenses' | 'accounts' | 'accounting' | 'tax';
    permissionResource: ModuleResource;
  }>;
}

/**
 * Eight-group enterprise navigation architecture (aligned with role-based visibility).
 */
export const ENTERPRISE_NAV_GROUPS: ReadonlyArray<EnterpriseNavGroup> = [
  {
    id: 'dashboard',
    label: 'Tableau de bord',
    items: [
      { id: 'dashboard', label: 'Tableau de bord', target: 'dashboard', permissionResource: 'dashboard' },
    ],
  },
  {
    id: 'finance',
    label: 'Finance & Comptabilité',
    items: [
      { id: 'finance', label: 'Facturation & Trésorerie', target: 'finance', financeTab: 'invoices', permissionResource: 'finance' },
      { id: 'accounting', label: 'Comptabilité SCF', target: 'finance', financeTab: 'accounting', permissionResource: 'finance' },
      { id: 'tax', label: 'Fiscalité DZ / G50', target: 'finance', financeTab: 'tax', permissionResource: 'finance' },
    ],
  },
  {
    id: 'commercial',
    label: 'Gestion commerciale',
    items: [
      { id: 'crm', label: 'Clients & Fournisseurs', target: 'crm', permissionResource: 'crm' },
      { id: 'contracts', label: 'Contrats & Accords', target: 'contracts', permissionResource: 'contracts' },
    ],
  },
  {
    id: 'operations',
    label: 'Opérations',
    items: [
      { id: 'projects', label: 'Projets & Chantiers', target: 'projects', permissionResource: 'projects' },
      { id: 'planning', label: 'Planning & Notes', target: 'planning', permissionResource: 'planning' },
      { id: 'stock', label: 'Stock & Achats', target: 'stock', permissionResource: 'stock' },
      { id: 'assets', label: 'Parc & Matériel', target: 'assets', permissionResource: 'assets' },
    ],
  },
  {
    id: 'hr',
    label: 'Ressources humaines',
    items: [
      { id: 'hr', label: 'RH & Congés', target: 'hr', permissionResource: 'hr' },
    ],
  },
  {
    id: 'analytics',
    label: 'Pilotage & Analyse',
    items: [
      { id: 'reports', label: 'Rapports & Exports', target: 'reports', permissionResource: 'reports' },
      { id: 'notifications', label: 'Alertes & Rappels', target: 'notifications', permissionResource: 'notifications' },
    ],
  },
  {
    id: 'documents',
    label: 'Documents & Administration',
    items: [
      { id: 'documents', label: 'Documents & Archives', target: 'documents', permissionResource: 'documents' },
      { id: 'approvals', label: 'Approbations', target: 'admin', adminTab: 'approvals', permissionResource: 'approvals' },
    ],
  },
  {
    id: 'security',
    label: 'Administration & Sécurité',
    items: [
      { id: 'admin', label: 'Administration', target: 'admin', adminTab: 'company', permissionResource: 'activities' },
    ],
  },
];

/**
 * Canonical 12-module ERP directory aligned between Windows/Web and Android.
 */
export const ERP_DIRECTORY_MODULES: ReadonlyArray<ErpDirectoryItem> = [
  {
    id: 'projects',
    label: 'Projets & Chantiers',
    description: 'Phases, activités, qualité et documents',
    group: 'operations',
    target: 'projects',
    permissionResource: 'projects',
    androidMode: 'native',
  },
  {
    id: 'contracts',
    label: 'Contrats & Accords',
    description: 'Échéances, avenants et renouvellements',
    group: 'operations',
    target: 'contracts',
    permissionResource: 'contracts',
    androidMode: 'web',
  },
  {
    id: 'crm',
    label: 'Clients & Fournisseurs',
    description: 'Répertoire CRM et pièces jointes',
    group: 'operations',
    target: 'crm',
    permissionResource: 'crm',
    androidMode: 'web',
  },
  {
    id: 'approvals',
    label: 'Approbations',
    description: 'Demandes et validations en attente',
    group: 'operations',
    target: 'admin',
    adminTab: 'approvals',
    permissionResource: 'approvals',
    androidMode: 'web',
  },
  {
    id: 'notes',
    label: 'Notes terrain',
    description: 'Notes et observations synchronisées hors ligne',
    group: 'operations',
    target: 'planning',
    permissionResource: 'notes',
    androidMode: 'native',
  },
  {
    id: 'finance',
    label: 'Finance & Facturation',
    description: 'Devis, factures, dépenses et paiements',
    group: 'resources',
    target: 'finance',
    permissionResource: 'finance',
    androidMode: 'web',
  },
  {
    id: 'stock',
    label: 'Stock & Achats',
    description: 'Produits, seuils critiques et commandes',
    group: 'resources',
    target: 'stock',
    permissionResource: 'stock',
    androidMode: 'web',
  },
  {
    id: 'hr',
    label: 'RH & Congés',
    description: 'Employés, contrats et suivi des absences',
    group: 'resources',
    target: 'hr',
    permissionResource: 'hr',
    androidMode: 'web',
  },
  {
    id: 'assets',
    label: 'Parc & Matériel',
    description: 'Véhicules, contrôles techniques et maintenance',
    group: 'resources',
    target: 'assets',
    permissionResource: 'assets',
    androidMode: 'web',
  },
  {
    id: 'documents',
    label: 'Documents & Archive',
    description: 'Versions, aperçu sécurisé et expirations',
    group: 'resources',
    target: 'documents',
    permissionResource: 'documents',
    androidMode: 'web',
  },
  {
    id: 'reports',
    label: 'Rapports & Exports',
    description: 'Analyses, bilans CSV, Excel et PDF',
    group: 'system',
    target: 'reports',
    permissionResource: 'reports',
    androidMode: 'web',
  },
  {
    id: 'admin',
    label: 'Administration',
    description: 'Entreprise, utilisateurs, appareils et sauvegardes',
    group: 'system',
    target: 'admin',
    adminTab: 'company',
    permissionResource: 'activities',
    androidMode: 'web',
  },
];

export interface DeepLinkTarget {
  module: AppNavModule | null;
  adminTab?: AdminDeepLinkTab;
  recordId: string | null;
  embedAndroid: boolean;
}

const VALID_NAV_MODULES = new Set<AppNavModule>([
  'dashboard',
  'notifications',
  'projects',
  'planning',
  'crm',
  'contracts',
  'finance',
  'stock',
  'hr',
  'assets',
  'documents',
  'reports',
  'admin',
]);

const VALID_ADMIN_TABS = new Set<AdminDeepLinkTab>([
  'company',
  'commercial',
  'approvals',
  'activities',
  'devices',
  'users',
  'backups',
  'audit',
  'docs',
  'diagnostics',
]);

/**
 * Parses URL query parameters (e.g. `?module=finance&embed=android`) into a safe ERP route.
 * Unknown or malformed values are ignored rather than throwing.
 */
export function parseModuleDeepLink(search: string): DeepLinkTarget {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawModule = (params.get('module') || '').trim().toLowerCase();
  const rawTab = (params.get('tab') || '').trim().toLowerCase();
  const recordId = (params.get('id') || '').trim() || null;
  const embedAndroid = params.get('embed') === 'android';

  if (!rawModule) {
    return { module: null, recordId, embedAndroid };
  }

  if (rawModule === 'approvals') {
    return { module: 'admin', adminTab: 'approvals', recordId, embedAndroid };
  }
  if (rawModule === 'notes' || rawModule === 'calendar' || rawModule === 'tasks') {
    return { module: 'planning', recordId, embedAndroid };
  }
  if (rawModule === 'alerts') {
    return { module: 'notifications', recordId, embedAndroid };
  }
  if (VALID_NAV_MODULES.has(rawModule as AppNavModule)) {
    const mod = rawModule as AppNavModule;
    const adminTab =
      mod === 'admin' && VALID_ADMIN_TABS.has(rawTab as AdminDeepLinkTab)
        ? (rawTab as AdminDeepLinkTab)
        : undefined;
    return { module: mod, adminTab, recordId, embedAndroid };
  }

  return { module: null, recordId, embedAndroid };
}

export function canViewDirectoryModule(role: RoleKey, item: ErpDirectoryItem): boolean {
  if (item.id === 'admin') {
    return hasPermission(role, 'admin', 'view') || hasPermission(role, 'activities', 'view');
  }
  return hasPermission(role, item.permissionResource, 'view');
}
