import type { LanguageCode, ProjectStatus, RoleKey, TaskStatus, InvoiceStatus, ApprovalStatus } from '../types/domain';

export const PROJECT_STATUS_LABELS: Record<LanguageCode, Record<ProjectStatus, string>> = {
  fr: {
    DRAFT: 'Brouillon',
    QUOTED: 'Devis envoyé',
    APPROVED: 'Approuvé',
    PLANNED: 'Planifié',
    IN_PROGRESS: 'En cours',
    QUALITY_CHECK: 'Contrôle qualité',
    COMPLETED: 'Terminé',
    ARCHIVED: 'Archivé',
  },
  en: {
    DRAFT: 'Draft',
    QUOTED: 'Quoted',
    APPROVED: 'Approved',
    PLANNED: 'Planned',
    IN_PROGRESS: 'In Progress',
    QUALITY_CHECK: 'Quality Check',
    COMPLETED: 'Completed',
    ARCHIVED: 'Archived',
  },
};

export const TASK_STATUS_LABELS: Record<LanguageCode, Record<TaskStatus, string>> = {
  fr: {
    TODO: 'À faire',
    IN_PROGRESS: 'En cours',
    BLOCKED: 'Bloquée',
    DONE: 'Terminée',
  },
  en: {
    TODO: 'To Do',
    IN_PROGRESS: 'In Progress',
    BLOCKED: 'Blocked',
    DONE: 'Done',
  },
};

export const INVOICE_STATUS_LABELS: Record<LanguageCode, Record<InvoiceStatus, string>> = {
  fr: {
    DRAFT: 'Brouillon',
    SENT: 'Émise',
    APPROVED: 'Acceptée',
    CONVERTED: 'Converti',
    PARTIAL: 'Partielle',
    PAID: 'Payée',
    OVERDUE: 'Échue',
    CANCELLED: 'Annulée',
  },
  en: {
    DRAFT: 'Draft',
    SENT: 'Sent',
    APPROVED: 'Approved',
    CONVERTED: 'Converted',
    PARTIAL: 'Partial',
    PAID: 'Paid',
    OVERDUE: 'Overdue',
    CANCELLED: 'Cancelled',
  },
};

export const APPROVAL_STATUS_LABELS: Record<LanguageCode, Record<ApprovalStatus, string>> = {
  fr: {
    PENDING: 'En attente',
    APPROVED: 'Approuvée',
    REJECTED: 'Rejetée',
    MORE_INFO: 'Précisions requises',
  },
  en: {
    PENDING: 'Pending',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    MORE_INFO: 'More Info',
  },
};

export const ROLE_LABELS: Record<LanguageCode, Record<RoleKey, string>> = {
  fr: {
    OWNER: 'Propriétaire',
    ADMIN: 'Administrateur',
    MANAGER: 'Responsable',
    SUPERVISOR: 'Chef de chantier',
    ACCOUNTANT: 'Comptable',
    EMPLOYEE: 'Collaborateur',
  },
  en: {
    OWNER: 'Owner',
    ADMIN: 'Administrator',
    MANAGER: 'Manager',
    SUPERVISOR: 'Supervisor',
    ACCOUNTANT: 'Accountant',
    EMPLOYEE: 'Employee',
  },
};

export const UI_LABELS = {
  fr: {
    brand: 'REVÊTEMENT',
    searchPlaceholder: 'Rechercher un chantier, client, facture, tâche…',
    quickCreate: 'Créer',
    online: 'En ligne',
    offline: 'Hors ligne',
    lastSync: 'Dernière sync',
    pendingOps: 'en attente',
    syncNow: 'Synchroniser',
    desktopMode: 'ERP Bureau',
    mobileMode: 'Compagnon Mobile',
    logout: 'Déconnexion',
    navGroups: {
      pilotage: 'Pilotage',
      operations: 'Opérations',
      commercial: 'Commercial',
      finance: 'Finance',
      resources: 'Ressources',
      library: 'Bibliothèque',
      admin: 'Administration',
    },
    nav: {
      dashboard: 'Tableau de bord',
      projects: 'Projets & Chantiers',
      planning: 'Planning & Tâches',
      crm: 'Clients & Fournisseurs',
      contracts: 'Contrats & Accords',
      finance: 'Finance & Facturation',
      stock: 'Stock & Achats',
      hr: 'Ressources humaines',
      assets: 'Véhicules & Équipements',
      documents: 'Documents & Archives',
      notifications: 'Alertes & Rappels',
      reports: 'Rapports & Analyses',
      admin: 'Administration',
    },
  },
  en: {
    brand: 'REVÊTEMENT',
    searchPlaceholder: 'Search project, client, invoice, task…',
    quickCreate: 'Create',
    online: 'Online',
    offline: 'Offline',
    lastSync: 'Last sync',
    pendingOps: 'pending',
    syncNow: 'Sync',
    desktopMode: 'Desktop ERP',
    mobileMode: 'Mobile Companion',
    logout: 'Sign out',
    navGroups: {
      pilotage: 'Command',
      operations: 'Operations',
      commercial: 'Commercial',
      finance: 'Finance',
      resources: 'Resources',
      library: 'Library',
      admin: 'Administration',
    },
    nav: {
      dashboard: 'Dashboard',
      projects: 'Projects & Sites',
      planning: 'Planning & Tasks',
      crm: 'Customers & Suppliers',
      contracts: 'Contracts & Agreements',
      finance: 'Finance & Billing',
      stock: 'Stock & Procurement',
      hr: 'Human Resources',
      assets: 'Vehicles & Equipment',
      documents: 'Documents & Archive',
      notifications: 'Alerts & Reminders',
      reports: 'Reports & Analytics',
      admin: 'Administration',
    },
  },
} as const;
