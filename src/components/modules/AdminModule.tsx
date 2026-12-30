import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity as ActivityIcon,
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  DatabaseBackup,
  Download,
  FileText,
  KeyRound,
  Pencil,
  Plus,
  Power,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest, downloadAuthorizedFile } from '../../api/client';
import { APPROVAL_STATUS_LABELS, ROLE_LABELS } from '../../i18n/strings';
import { hasPermission } from '../../domain/rbac';
import {
  AUDIT_ACTION_LABELS,
  filterAdminUsers,
  filterAuditEvents,
  filterDeviceSessions,
  formatRoleFr,
  type AuditCategoryKey,
} from '../../domain/admin';
import type {
  Activity,
  ApprovalItem,
  AuditEvent,
  BackupEntry,
  DeviceSession,
  LanguageCode,
  RoleKey,
  UserProfile,
} from '../../types/domain';
import { CollapsibleSectionNav, type SectionNavGroup } from '../ui/CollapsibleSectionNav';
import {
  Button,
  ConfirmDeleteModal,
  CurrencyText,
  EmptyState,
  Field,
  LoadingRows,
  Modal,
  Panel,
  SectionHeader,
  StatusText,
  inputCls,
} from '../ui/Primitives';
import { CompanyLicensePanel } from './CompanyLicensePanel';
import { CommercialConsolePanel } from './CommercialConsolePanel';

interface AdminOverview {
  company: {
    companyName: string;
    legalForm: string;
    taxId: string;
    address: string;
    phone: string;
    email: string;
    currency: string;
    defaultTvaBps: number;
    autoBackupEnabled?: boolean;
    autoBackupIntervalHours?: number;
  };
  users: UserProfile[];
  auditEvents: AuditEvent[];
  backups: BackupEntry[];
}

interface SystemHealth {
  status: string;
  uptimeSeconds: number;
  dbSizeBytes: number;
  uploadCount: number;
  uploadSizeBytes: number;
  backupCount: number;
  latestBackup: { fileName: string; sizeBytes: number; createdAt: string } | null;
  autoBackupEnabled: boolean;
  autoBackupIntervalHours: number;
  activeSessionsCount: number;
  timestamp: string;
}

interface AccountRequest {
  id: string;
  fullName: string;
  username?: string | null;
  email: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  reviewedAt?: string | null;
  decisionNote?: string;
}

interface GuideSummary {
  id: string;
  title: string;
  subtitle: string;
  audience: string;
  updatedAt: string;
}

interface GuideDetail extends GuideSummary {
  sections: Array<{
    heading: string;
    paragraphs?: string[];
    bullets?: string[];
  }>;
}

interface ConsistencyCheckItem {
  id: string;
  category: string;
  title: string;
  severity: 'CRITICAL' | 'WARNING' | 'OK';
  count: number;
  detail: string;
}

interface ConsistencyReport {
  companyId: string;
  checkedAt: string;
  overallStatus: 'CRITICAL' | 'WARNING' | 'OK';
  summary: {
    totalChecks: number;
    okCount: number;
    warningCount: number;
    criticalCount: number;
  };
  checks: ConsistencyCheckItem[];
  localizationPacks: Array<{
    countryCode: string;
    countryName: string;
    accountingStandard: string;
    defaultCurrency: string;
    status: 'IMPLEMENTED_PENDING_CPA_SIGNOFF' | 'FRAMEWORK_ONLY';
  }>;
}

type AdminTab =
  | 'company'
  | 'commercial'
  | 'approvals'
  | 'activities'
  | 'users'
  | 'accountRequests'
  | 'devices'
  | 'backups'
  | 'audit'
  | 'docs'
  | 'diagnostics';

const ADMIN_TAB_STORAGE_KEY = 'rvt_admin_active_tab_v1';
const ADMIN_SIDEBAR_STORAGE_KEY = 'rvt_admin_sidebar_collapsed_v1';
const ADMIN_GROUPS_STORAGE_KEY = 'rvt_admin_collapsed_groups_v1';

const ADMIN_ONLY_TABS: AdminTab[] = ['company', 'commercial', 'users', 'accountRequests', 'backups', 'audit', 'docs', 'diagnostics'];

const PLATFORM_LABELS: Record<string, string> = {
  WINDOWS_ERP: 'Poste Windows',
  ANDROID_COMPANION: 'Application Android',
  WEB: 'Navigateur Web',
};

const EDITABLE_ROLES: Array<'ADMIN' | 'MANAGER' | 'SUPERVISOR' | 'ACCOUNTANT' | 'EMPLOYEE'> = [
  'ADMIN',
  'MANAGER',
  'SUPERVISOR',
  'ACCOUNTANT',
  'EMPLOYEE',
];

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} j ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  return `${Math.max(1, minutes)} min`;
}

function readStoredTab(): AdminTab | null {
  try {
    const raw = localStorage.getItem(ADMIN_TAB_STORAGE_KEY);
    const valid: AdminTab[] = ['company', 'commercial', 'approvals', 'activities', 'users', 'accountRequests', 'devices', 'backups', 'audit', 'docs', 'diagnostics'];
    return valid.includes(raw as AdminTab) ? (raw as AdminTab) : null;
  } catch {
    return null;
  }
}

function readStoredSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(ADMIN_SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readStoredCollapsedGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(ADMIN_GROUPS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function InlineFormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function AdminModule({
  role,
  lang,
  initialTab,
}: {
  role: RoleKey;
  lang: LanguageCode;
  initialTab?: AdminTab;
}) {
  const canManage = hasPermission(role, 'admin', 'manage');
  const canViewAdmin = hasPermission(role, 'admin', 'view');
  const canViewApprovals = hasPermission(role, 'approvals', 'view');

  const resolveAllowedTab = (candidate: AdminTab | null | undefined): AdminTab => {
    if (candidate) {
      if (!canViewAdmin && ADMIN_ONLY_TABS.includes(candidate)) return 'activities';
      if (candidate === 'approvals' && !canViewApprovals) return canViewAdmin ? 'company' : 'activities';
      return candidate;
    }
    return canViewAdmin ? 'company' : 'activities';
  };

  const [tab, setTab] = useState<AdminTab>(() => resolveAllowedTab(initialTab || readStoredTab()));
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readStoredSidebarCollapsed());
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => readStoredCollapsedGroups());

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [consistency, setConsistency] = useState<ConsistencyReport | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [accountRequests, setAccountRequests] = useState<AccountRequest[]>([]);
  const [decidingAccountRequestId, setDecidingAccountRequestId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<DeviceSession[]>([]);
  const [guides, setGuides] = useState<GuideSummary[]>([]);
  const [activeGuide, setActiveGuide] = useState<GuideDetail | null>(null);
  const [guideLoading, setGuideLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [activitySearch, setActivitySearch] = useState('');
  const [approvalFilter, setApprovalFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'ALL' | RoleKey>('ALL');
  const [userStatusFilter, setUserStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  const [sessionSearch, setSessionSearch] = useState('');
  const [sessionStatusFilter, setSessionStatusFilter] = useState<'ALL' | 'ACTIVE' | 'REVOKED'>('ALL');
  const [sessionPlatformFilter, setSessionPlatformFilter] = useState<'ALL' | 'WINDOWS_ERP' | 'ANDROID_COMPANION' | 'WEB'>('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<AuditCategoryKey>('ALL');
  const [auditRoleFilter, setAuditRoleFilter] = useState<'ALL' | RoleKey>('ALL');

  // Activity create / edit forms
  const [actOpen, setActOpen] = useState(false);
  const [actEditing, setActEditing] = useState<Activity | null>(null);
  const [actName, setActName] = useState('');
  const [actDesc, setActDesc] = useState('');
  const [actColor, setActColor] = useState('#A51E50');
  const [actFormError, setActFormError] = useState('');
  const [savingAct, setSavingAct] = useState(false);
  const [togglingActId, setTogglingActId] = useState<string | null>(null);

  // User create / edit / reset / suspend forms
  const [userOpen, setUserOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uRole, setURole] = useState<RoleKey>('EMPLOYEE');
  const [uTitle, setUTitle] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [userFormError, setUserFormError] = useState('');
  const [savingUser, setSavingUser] = useState(false);
  const [suspendUserTarget, setSuspendUserTarget] = useState<UserProfile | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetFormError, setResetFormError] = useState('');
  const [resetting, setResetting] = useState(false);

  // Session revoke confirmation
  const [revokeTarget, setRevokeTarget] = useState<DeviceSession | null>(null);
  const [revokingSession, setRevokingSession] = useState(false);
  const [revokeError, setRevokeError] = useState('');

  // Reject approval modal
  const [rejectTarget, setRejectTarget] = useState<ApprovalItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [decidingId, setDecidingId] = useState<string | null>(null);

  // Delete modals
  const [deleteActTarget, setDeleteActTarget] = useState<Activity | null>(null);
  const [deleteActError, setDeleteActError] = useState('');
  const [deletingAct, setDeletingAct] = useState(false);
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserProfile | null>(null);
  const [deleteBackupTarget, setDeleteBackupTarget] = useState<BackupEntry | null>(null);
  const [deleteAdminError, setDeleteAdminError] = useState('');
  const [deletingAdmin, setDeletingAdmin] = useState(false);

  // Company settings
  const emptyCompanyForm = {
    companyName: '',
    legalForm: '',
    taxId: '',
    address: '',
    phone: '',
    email: '',
    defaultTvaPct: '',
    autoBackupEnabled: true,
    autoBackupIntervalHours: '24',
  };
  const [companyForm, setCompanyForm] = useState(emptyCompanyForm);
  const [savedCompanyForm, setSavedCompanyForm] = useState(emptyCompanyForm);
  const [savingCompany, setSavingCompany] = useState(false);

  // Backups
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [verifyingBackup, setVerifyingBackup] = useState<string | null>(null);
  const [backupCheckMap, setBackupCheckMap] = useState<Record<string, { valid: boolean; summary: string }>>({});
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null);
  const [restoreError, setRestoreError] = useState('');
  const [restoring, setRestoring] = useState(false);

  const selectTab = (next: AdminTab) => {
    const allowed = resolveAllowedTab(next);
    setTab(allowed);
    setMessage(null);
    setError(null);
    try {
      localStorage.setItem(ADMIN_TAB_STORAGE_KEY, allowed);
    } catch {
      // ignore storage errors
    }
  };

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(ADMIN_SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        localStorage.setItem(ADMIN_GROUPS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  async function load(opts?: { silent?: boolean }) {
    if (opts?.silent) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [acts, apprs, sess] = await Promise.all([
        apiRequest<Activity[]>('/api/activities'),
        canViewApprovals ? apiRequest<ApprovalItem[]>('/api/approvals') : Promise.resolve([]),
        apiRequest<DeviceSession[]>('/api/auth/sessions'),
      ]);
      setActivities(acts);
      setApprovals(apprs);
      setSessions(sess);
      if (canViewAdmin) {
        const [ov, guideList] = await Promise.all([
          apiRequest<AdminOverview>('/api/admin/overview'),
          apiRequest<GuideSummary[]>('/api/admin/docs'),
        ]);
        setOverview(ov);
        setGuides(guideList);
        const requests = await apiRequest<AccountRequest[]>('/api/admin/account-requests');
        setAccountRequests(requests);
        const mapped = {
          companyName: ov.company.companyName,
          legalForm: ov.company.legalForm,
          taxId: ov.company.taxId,
          address: ov.company.address,
          phone: ov.company.phone,
          email: ov.company.email,
          defaultTvaPct: ov.company.defaultTvaBps > 0 ? String(ov.company.defaultTvaBps / 100) : '',
          autoBackupEnabled: ov.company.autoBackupEnabled !== false,
          autoBackupIntervalHours: String(ov.company.autoBackupIntervalHours || 24),
        };
        setCompanyForm(mapped);
        setSavedCompanyForm(mapped);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger les données d’administration.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  async function handleAccountRequestDecision(request: AccountRequest, decision: 'APPROVE' | 'REJECT') {
    const actionLabel = decision === 'APPROVE' ? 'approuver' : 'rejeter';
    if (!window.confirm(`Voulez-vous ${actionLabel} la demande de ${request.fullName} (${request.email}) ?`)) return;
    setDecidingAccountRequestId(request.id);
    setError(null);
    setMessage(null);
    try {
      await apiRequest(`/api/admin/account-requests/${encodeURIComponent(request.id)}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setMessage(decision === 'APPROVE' ? `Compte collaborateur créé pour ${request.fullName}.` : `Demande de ${request.fullName} rejetée.`);
      await load({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de traiter cette demande.');
    } finally {
      setDecidingAccountRequestId(null);
    }
  }

  async function loadHealth() {
    if (!canViewAdmin) return;
    setHealthLoading(true);
    setError(null);
    try {
      const [healthRes, consistencyRes] = await Promise.allSettled([
        apiRequest<SystemHealth>('/api/admin/diagnostics'),
        apiRequest<ConsistencyReport>('/api/admin/consistency-check'),
      ]);
      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value);
      } else {
        setError(healthRes.reason instanceof Error ? healthRes.reason.message : 'Impossible de vérifier l’état du système.');
      }
      if (consistencyRes.status === 'fulfilled') {
        setConsistency(consistencyRes.value);
      }
    } finally {
      setHealthLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (initialTab) {
      setTab(resolveAllowedTab(initialTab));
    }
  }, [initialTab, canViewAdmin, canViewApprovals]);

  useEffect(() => {
    if (tab === 'diagnostics' && canViewAdmin && !health && !healthLoading) {
      void loadHealth();
    }
  }, [tab, canViewAdmin]);

  useEffect(() => {
    if (tab === 'docs' && canViewAdmin && !activeGuide && guides.length > 0 && !guideLoading) {
      void handleOpenGuide(guides[0].id);
    }
  }, [tab, canViewAdmin, guides]);

  // --- Activities ---
  function openCreateActivity() {
    setActEditing(null);
    setActName('');
    setActDesc('');
    setActColor('#A51E50');
    setActFormError('');
    setActOpen(true);
  }

  function openEditActivity(act: Activity) {
    setActEditing(act);
    setActName(act.displayName);
    setActDesc(act.description || '');
    setActColor(act.colorHex || '#A51E50');
    setActFormError('');
    setActOpen(true);
  }

  async function handleSaveActivity(e: React.FormEvent) {
    e.preventDefault();
    if (actName.trim().length < 2) {
      setActFormError('Le nom affiché doit contenir au moins 2 caractères.');
      return;
    }
    setSavingAct(true);
    setActFormError('');
    setMessage(null);
    try {
      if (actEditing) {
        await apiRequest(`/api/activities/${actEditing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            displayName: actName.trim(),
            description: actDesc.trim(),
            colorHex: actColor,
          }),
        });
        setMessage(`Activité « ${actName.trim()} » mise à jour.`);
      } else {
        await apiRequest('/api/activities', {
          method: 'POST',
          body: JSON.stringify({
            displayName: actName.trim(),
            description: actDesc.trim(),
            colorHex: actColor,
          }),
        });
        setMessage(`Nouvelle activité « ${actName.trim()} » ajoutée.`);
      }
      setActOpen(false);
      setActEditing(null);
      setActName('');
      setActDesc('');
      await load({ silent: true });
    } catch (err) {
      setActFormError(err instanceof Error ? err.message : 'Impossible d’enregistrer cette activité.');
    } finally {
      setSavingAct(false);
    }
  }

  async function handleToggleActivity(act: Activity) {
    setTogglingActId(act.id);
    setError(null);
    setMessage(null);
    try {
      await apiRequest(`/api/activities/${act.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !act.isActive }),
      });
      setActivities((prev) =>
        prev.map((item) => (item.id === act.id ? { ...item, isActive: !act.isActive } : item))
      );
      setMessage(
        act.isActive
          ? `Activité « ${act.displayName} » désactivée (les projets historiques restent intacts).`
          : `Activité « ${act.displayName} » réactivée.`
      );
      await load({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de modifier cette activité.');
    } finally {
      setTogglingActId(null);
    }
  }

  async function handleDeleteActivity() {
    if (!deleteActTarget) return;
    setDeletingAct(true);
    setDeleteActError('');
    try {
      await apiRequest(`/api/activities/${deleteActTarget.id}`, { method: 'DELETE' });
      const removed = deleteActTarget;
      setActivities((prev) => prev.filter((item) => item.id !== removed.id));
      setDeleteActTarget(null);
      setMessage(`Activité « ${removed.displayName} » supprimée.`);
      await load({ silent: true });
    } catch (err) {
      setDeleteActError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeletingAct(false);
    }
  }

  // --- Users ---
  function openCreateUser() {
    setEditingUser(null);
    setUName('');
    setUEmail('');
    setURole('EMPLOYEE');
    setUTitle('');
    setUPhone('');
    setUPassword('');
    setUserFormError('');
    setUserOpen(true);
  }

  function openEditUser(user: UserProfile) {
    setEditingUser(user);
    setUName(user.fullName);
    setUEmail(user.email);
    setURole(user.role);
    setUTitle(user.title || '');
    setUPhone(user.phone || '');
    setUPassword('');
    setUserFormError('');
    setUserOpen(true);
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    if (uName.trim().length < 2) {
      setUserFormError('Le nom complet doit contenir au moins 2 caractères.');
      return;
    }
    if (uTitle.trim().length < 2) {
      setUserFormError('La fonction doit contenir au moins 2 caractères.');
      return;
    }
    if (!editingUser && uPassword.length < 8) {
      setUserFormError('Le mot de passe initial doit contenir au moins 8 caractères.');
      return;
    }
    setSavingUser(true);
    setUserFormError('');
    setMessage(null);
    try {
      if (editingUser) {
        const updated = await apiRequest<UserProfile>(`/api/admin/users/${editingUser.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: uName.trim(),
            email: uEmail.trim(),
            role: uRole,
            title: uTitle.trim(),
            phone: uPhone.trim(),
          }),
        });
        setOverview((prev) =>
          prev ? { ...prev, users: prev.users.map((u) => (u.id === updated.id ? updated : u)) } : prev
        );
        setMessage(`Compte « ${updated.fullName} » mis à jour.`);
      } else {
        await apiRequest('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            fullName: uName.trim(),
            email: uEmail.trim(),
            role: uRole,
            title: uTitle.trim(),
            phone: uPhone.trim(),
            password: uPassword,
          }),
        });
        setMessage(`Compte collaborateur « ${uName.trim()} » créé avec succès.`);
      }
      setUserOpen(false);
      setEditingUser(null);
      setUPassword('');
      await load({ silent: true });
    } catch (err) {
      setUserFormError(err instanceof Error ? err.message : 'Impossible d’enregistrer ce compte.');
    } finally {
      setSavingUser(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPassword.length < 8) {
      setResetFormError('Le mot de passe doit contenir au moins 8 caractères.');
      return;
    }
    setResetting(true);
    setResetFormError('');
    setMessage(null);
    try {
      await apiRequest(`/api/admin/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPassword }),
      });
      setMessage(`Mot de passe de « ${resetTarget.fullName} » réinitialisé et sessions précédentes révoquées.`);
      setResetTarget(null);
      setResetPassword('');
      await load({ silent: true });
    } catch (err) {
      setResetFormError(err instanceof Error ? err.message : 'Impossible de réinitialiser le mot de passe.');
    } finally {
      setResetting(false);
    }
  }

  async function handleToggleUserConfirmed(user: UserProfile) {
    setTogglingUserId(user.id);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ ok: boolean; isActive: boolean }>(`/api/admin/users/${user.id}/toggle`, {
        method: 'PATCH',
      });
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) => (u.id === user.id ? { ...u, isActive: res.isActive } : u)),
            }
          : prev
      );
      setSuspendUserTarget(null);
      setMessage(
        res.isActive
          ? `Compte « ${user.fullName} » réactivé.`
          : `Compte « ${user.fullName} » suspendu et sessions actives révoquées.`
      );
      await load({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de modifier le statut de ce compte.');
    } finally {
      setTogglingUserId(null);
    }
  }

  async function handleDeleteUser() {
    if (!deleteUserTarget) return;
    setDeletingAdmin(true);
    setDeleteAdminError('');
    try {
      await apiRequest(`/api/admin/users/${deleteUserTarget.id}`, { method: 'DELETE' });
      const removed = deleteUserTarget;
      setOverview((prev) =>
        prev ? { ...prev, users: prev.users.filter((u) => u.id !== removed.id) } : prev
      );
      setDeleteUserTarget(null);
      setMessage(`Compte « ${removed.fullName} » supprimé.`);
      await load({ silent: true });
    } catch (err) {
      setDeleteAdminError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeletingAdmin(false);
    }
  }

  // --- Sessions ---
  async function handleRevokeSessionConfirmed() {
    if (!revokeTarget) return;
    setRevokingSession(true);
    setRevokeError('');
    setMessage(null);
    try {
      await apiRequest(`/api/auth/sessions/${revokeTarget.id}/revoke`, { method: 'POST' });
      const target = revokeTarget;
      setRevokeTarget(null);
      setMessage(`Accès de « ${target.deviceName} » révoqué immédiatement.`);
      await load({ silent: true });
    } catch (err) {
      setRevokeError(err instanceof Error ? err.message : 'Impossible de révoquer cette session.');
    } finally {
      setRevokingSession(false);
    }
  }

  // --- Approvals ---
  async function handleDecide(item: ApprovalItem, decision: 'APPROVED' | 'REJECTED' | 'MORE_INFO', reason?: string) {
    if (decision === 'REJECTED' && !reason?.trim()) {
      setRejectError('Veuillez saisir un motif de rejet.');
      return;
    }
    setDecidingId(item.id);
    setError(null);
    setRejectError('');
    setMessage(null);
    try {
      await apiRequest(`/api/approvals/${item.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason: reason?.trim() }),
      });
      setRejectTarget(null);
      setRejectReason('');
      setMessage(`Décision enregistrée pour ${item.reference}.`);
      await load({ silent: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Décision refusée.';
      if (decision === 'REJECTED') setRejectError(msg);
      else setError(msg);
    } finally {
      setDecidingId(null);
    }
  }

  // --- Backups ---
  async function handleBackup() {
    setCreatingBackup(true);
    setError(null);
    setMessage(null);
    try {
      const entry = await apiRequest<BackupEntry>('/api/admin/backups', { method: 'POST' });
      setOverview((prev) =>
        prev ? { ...prev, backups: [entry, ...prev.backups] } : prev
      );
      setMessage(`Sauvegarde créée : ${entry.fileName} (${formatSize(entry.sizeBytes)}).`);
      await load({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer la sauvegarde.');
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleDeleteBackup() {
    if (!deleteBackupTarget) return;
    setDeletingAdmin(true);
    setDeleteAdminError('');
    try {
      await apiRequest(`/api/admin/backups/${encodeURIComponent(deleteBackupTarget.fileName)}`, { method: 'DELETE' });
      const removed = deleteBackupTarget;
      setOverview((prev) =>
        prev ? { ...prev, backups: prev.backups.filter((b) => b.fileName !== removed.fileName) } : prev
      );
      setDeleteBackupTarget(null);
      setMessage(`Sauvegarde « ${removed.fileName} » supprimée.`);
      await load({ silent: true });
    } catch (err) {
      setDeleteAdminError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeletingAdmin(false);
    }
  }

  async function handleVerifyBackup(fileName: string) {
    setVerifyingBackup(fileName);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{
        valid: boolean;
        tableCount: number;
        projectCount: number;
        uploadedFilesChecked?: number;
        missingOrCorruptFiles?: string[];
      }>(`/api/admin/backups/${encodeURIComponent(fileName)}/verify`, { method: 'POST' });
      const filesInfo =
        typeof res.uploadedFilesChecked === 'number' ? `, ${res.uploadedFilesChecked} document(s) vérifié(s)` : '';
      const summary = res.valid
        ? `Intégrité confirmée (${res.projectCount} chantier(s)${filesInfo})`
        : `Échec (${res.missingOrCorruptFiles?.length || 0} fichier(s) manquant(s) ou altéré(s))`;
      setBackupCheckMap((prev) => ({ ...prev, [fileName]: { valid: res.valid, summary } }));
      setMessage(res.valid ? `${fileName} : ${summary}.` : `Alerte sur ${fileName} : ${summary}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de vérifier cette sauvegarde.');
    } finally {
      setVerifyingBackup(null);
    }
  }

  async function handleTestRestoreBackup(fileName: string) {
    setVerifyingBackup(fileName);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{
        restorable: boolean;
        tableCount: number;
        foreignKeyViolations: number;
        rowCounts: Record<string, number>;
        uploadedFilesVerified: number;
      }>(`/api/admin/backups/${encodeURIComponent(fileName)}/test-restore`, { method: 'POST' });
      const summary = res.restorable
        ? `Restauration à blanc validée (${res.tableCount} tables, ${res.rowCounts.projects ?? 0} chantier(s), ${res.rowCounts.invoices ?? 0} facture(s), 0 anomalie FK)`
        : `Échec du test à blanc (${res.foreignKeyViolations} anomalie(s) FK)`;
      setBackupCheckMap((prev) => ({ ...prev, [fileName]: { valid: res.restorable, summary } }));
      setMessage(res.restorable ? `${fileName} : ${summary}.` : `Alerte sur ${fileName} : ${summary}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de tester la restauration de cette sauvegarde.');
    } finally {
      setVerifyingBackup(null);
    }
  }

  async function handleSaveCompany(e: React.FormEvent) {
    e.preventDefault();
    if (companyForm.companyName.trim().length < 2) {
      setError('La raison sociale doit contenir au moins 2 caractères.');
      return;
    }
    setSavingCompany(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/api/admin/company', {
        method: 'PATCH',
        body: JSON.stringify({
          companyName: companyForm.companyName.trim(),
          legalForm: companyForm.legalForm.trim(),
          taxId: companyForm.taxId.trim(),
          address: companyForm.address.trim(),
          phone: companyForm.phone.trim(),
          email: companyForm.email.trim(),
          defaultTvaBps: Math.round((Number(companyForm.defaultTvaPct) || 0) * 100),
          autoBackupEnabled: companyForm.autoBackupEnabled,
          autoBackupIntervalHours: Math.max(1, Math.min(168, Number(companyForm.autoBackupIntervalHours) || 24)),
        }),
      });
      setMessage('Informations de l’entreprise et fréquence de sauvegarde mises à jour.');
      await load({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’enregistrer les paramètres.');
    } finally {
      setSavingCompany(false);
    }
  }

  async function handleRestoreBackup() {
    if (!restoreTarget) return;
    setRestoring(true);
    setRestoreError('');
    setMessage(null);
    try {
      const res = await apiRequest<{ restoredFrom: string; tableCount: number; restoredFiles?: number; safetyBackup?: string }>(
        `/api/admin/backups/${encodeURIComponent(restoreTarget.fileName)}/restore`,
        { method: 'POST' }
      );
      setRestoreTarget(null);
      setMessage(
        `Données restaurées depuis ${res.restoredFrom} (${res.restoredFiles ?? 0} document(s)). Instantané de sécurité : ${res.safetyBackup || 'créé'}.`
      );
      await load({ silent: true });
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Échec de la restauration.');
    } finally {
      setRestoring(false);
    }
  }

  async function handleOpenGuide(id: string) {
    setGuideLoading(true);
    setError(null);
    try {
      const res = await apiRequest<GuideDetail>(`/api/admin/docs/${id}`);
      setActiveGuide(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’ouvrir ce guide.');
    } finally {
      setGuideLoading(false);
    }
  }

  const companyDirty = useMemo(
    () => JSON.stringify(companyForm) !== JSON.stringify(savedCompanyForm),
    [companyForm, savedCompanyForm]
  );

  const pendingApprovalsCount = useMemo(
    () => approvals.filter((a) => a.status === 'PENDING').length,
    [approvals]
  );

  const activeSessionsCount = useMemo(
    () => sessions.filter((s) => !s.revokedAt).length,
    [sessions]
  );

  const filteredActivities = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    if (!q) return activities;
    return activities.filter(
      (a) =>
        a.displayName.toLowerCase().includes(q) ||
        (a.description || '').toLowerCase().includes(q)
    );
  }, [activities, activitySearch]);

  const filteredApprovals = useMemo(() => {
    if (approvalFilter === 'ALL') return approvals;
    return approvals.filter((a) => a.status === approvalFilter);
  }, [approvals, approvalFilter]);

  const filteredUsers = useMemo(
    () => filterAdminUsers(overview?.users || [], userSearch, userRoleFilter, userStatusFilter),
    [overview?.users, userSearch, userRoleFilter, userStatusFilter]
  );

  const filteredSessions = useMemo(
    () => filterDeviceSessions(sessions, sessionSearch, sessionStatusFilter, sessionPlatformFilter),
    [sessions, sessionSearch, sessionStatusFilter, sessionPlatformFilter]
  );

  const filteredAudit = useMemo(
    () => filterAuditEvents(overview?.auditEvents || [], auditSearch, auditCategoryFilter, auditRoleFilter),
    [overview?.auditEvents, auditSearch, auditCategoryFilter, auditRoleFilter]
  );

  const navGroups: Array<SectionNavGroup<AdminTab>> = useMemo(
    () =>
      [
        {
          id: 'org',
          label: 'Organisation',
          items: [
            ...(canViewAdmin ? [{ key: 'company' as AdminTab, label: 'Configuration', Icon: Building2 }] : []),
            ...(canViewAdmin ? [{ key: 'commercial' as AdminTab, label: 'Offres & Sociétés', Icon: ShoppingBag }] : []),
            { key: 'activities' as AdminTab, label: 'Activités', Icon: Power },
            ...(canViewApprovals
              ? [{ key: 'approvals' as AdminTab, label: 'Approbations', Icon: ClipboardCheck, badge: pendingApprovalsCount }]
              : []),
          ],
        },
        {
          id: 'security',
          label: 'Sécurité & accès',
          items: [
            ...(canViewAdmin ? [{ key: 'users' as AdminTab, label: 'Utilisateurs & rôles', Icon: Users }] : []),
            ...(canViewAdmin ? [{ key: 'accountRequests' as AdminTab, label: 'Demandes de compte', Icon: ClipboardCheck, badge: accountRequests.filter((r) => r.status === 'PENDING').length }] : []),
            { key: 'devices' as AdminTab, label: 'Appareils & sessions', Icon: Smartphone, badge: activeSessionsCount > 0 ? undefined : 0 },
            ...(canViewAdmin ? [{ key: 'audit' as AdminTab, label: 'Journal d’audit', Icon: ShieldCheck }] : []),
          ],
        },
        ...(canViewAdmin
          ? [
              {
                id: 'continuity',
                label: 'Continuité & aide',
                items: [
                  { key: 'backups' as AdminTab, label: 'Sauvegardes', Icon: DatabaseBackup },
                  { key: 'docs' as AdminTab, label: 'Guides d’utilisation', Icon: BookOpen },
                  { key: 'diagnostics' as AdminTab, label: 'État du système', Icon: ActivityIcon },
                ],
              },
            ]
          : []),
      ].filter((g) => g.items.length > 0),
    [canViewAdmin, canViewApprovals, pendingApprovalsCount, activeSessionsCount, accountRequests]
  );

  if (loading) return <LoadingRows count={5} />;

  return (
    <div className="space-y-5">
      <SectionHeader
        title={canViewAdmin ? 'Administration' : 'Activités & approbations'}
        subtitle={
          canViewAdmin
            ? 'Configuration de l’entreprise, gestion des accès, sécurité, sauvegardes et guides pratiques.'
            : 'Consultez les activités de l’entreprise, vos demandes d’approbation et vos appareils connectés.'
        }
        action={
          <Button
            variant="secondary"
            size="sm"
            disabled={refreshing}
            onClick={() => {
              void load({ silent: true });
              if (tab === 'diagnostics' && canViewAdmin) void loadHealth();
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Actualisation…' : 'Actualiser'}</span>
          </Button>
        }
      />

      {/* Quiet inline summary counters (no static pill enclosures) */}
      {canViewAdmin && overview && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
          <span>
            <strong className="font-mono-tabular text-[var(--text-primary)]">{overview.users.filter((u) => u.isActive).length}</strong>/{overview.users.length} utilisateur(s) actif(s)
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-[var(--text-muted)]">·</span>
          <span>
            <strong className="font-mono-tabular text-[var(--text-primary)]">{activeSessionsCount}</strong> session(s) ouverte(s)
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-[var(--text-muted)]">·</span>
          <span>
            <strong className="font-mono-tabular text-[var(--text-primary)]">{overview.backups.length}</strong> sauvegarde(s)
          </span>
          {canViewApprovals && (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-[var(--text-muted)]">·</span>
              <span>
                <strong className={`font-mono-tabular ${pendingApprovalsCount > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-primary)]'}`}>
                  {pendingApprovalsCount}
                </strong> approbation(s) en attente
              </span>
            </>
          )}
        </div>
      )}

      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--success)]/40 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success)]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{message}</span>
          </span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Fermer le message"
            className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Fermer l’alerte"
            className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Vertical scrollable & collapsible navigation + independent main content viewport */}
      <div className="flex flex-col lg:flex-row gap-5 items-stretch lg:items-start">
        <CollapsibleSectionNav
          title="Administration"
          groups={navGroups}
          activeKey={tab}
          onSelect={selectTab}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={toggleSidebar}
          collapsedGroups={collapsedGroups}
          onToggleGroup={toggleGroup}
        />

        <div className="flex-1 min-w-0 space-y-5">
          {/* 1. Configuration / Company Settings, Onboarding & Commercial Licensing */}
          {tab === 'company' && overview && canViewAdmin && (
            <CompanyLicensePanel
              canManage={canManage}
              usersCount={overview.users.length}
              backupsCount={overview.backups.length}
              onNavigateTab={(target) => selectTab(target)}
              onSaved={() => void load({ silent: true })}
            />
          )}

          {/* 1b. Commercial Offers, Multi-Company Portfolio & Revenue Simulator */}
          {tab === 'commercial' && canViewAdmin && (
            <CommercialConsolePanel
              role={role}
              onCompanyChanged={() => void load({ silent: true })}
            />
          )}

          {/* 2. Business Activities */}
          {tab === 'activities' && (
            <Panel className="p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
                <div>
                  <h3 className="font-display text-base font-semibold">Activités de l’entreprise</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Gérez vos métiers (peinture, sablage, résine, protection). Les chantiers passés conservent toujours leur référence.
                  </p>
                </div>
                {hasPermission(role, 'activities', 'create') && (
                  <Button variant="primary" size="sm" onClick={openCreateActivity}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Nouvelle activité</span>
                  </Button>
                )}
              </div>

              {activities.length > 0 && (
                <div className="relative">
                  <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={activitySearch}
                    onChange={(e) => setActivitySearch(e.target.value)}
                    placeholder="Rechercher une activité ou description…"
                    className={`${inputCls} pl-9`}
                  />
                </div>
              )}

              {filteredActivities.length === 0 ? (
                <EmptyState
                  title={activities.length === 0 ? 'Aucune activité configurée' : 'Aucune activité correspondante'}
                  description={
                    activities.length === 0
                      ? 'Ajoutez vos premières activités pour structurer les devis et les chantiers.'
                      : 'Modifiez votre recherche pour afficher les activités enregistrées.'
                  }
                  action={
                    activities.length === 0 && hasPermission(role, 'activities', 'create') ? (
                      <Button variant="primary" size="sm" onClick={openCreateActivity}>
                        <Plus className="h-3.5 w-3.5" />
                        <span>Ajouter une activité</span>
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {filteredActivities.map((a) => (
                    <div key={a.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5">
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          className="mt-1.5 h-3 w-3 rounded-sm shrink-0 border border-white/15"
                          style={{ backgroundColor: a.colorHex || '#A51E50' }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-sm text-[var(--text-primary)]">{a.displayName}</p>
                          <p className="text-xs text-[var(--text-secondary)]">{a.description || 'Aucune description renseignée.'}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusText label={a.isActive ? 'Active' : 'Désactivée'} tone={a.isActive ? 'success' : 'neutral'} />
                        {hasPermission(role, 'activities', 'edit') && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Modifier l’activité"
                              aria-label={`Modifier ${a.displayName}`}
                              onClick={() => openEditActivity(a)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={togglingActId === a.id}
                              onClick={() => void handleToggleActivity(a)}
                            >
                              <Power className="h-3.5 w-3.5" />
                              <span>{a.isActive ? 'Désactiver' : 'Réactiver'}</span>
                            </Button>
                          </>
                        )}
                        {hasPermission(role, 'activities', 'delete') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                            aria-label={`Supprimer ${a.displayName}`}
                            onClick={() => {
                              setDeleteActError('');
                              setDeleteActTarget(a);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {/* 3. Approvals */}
          {tab === 'approvals' && (
            <div className="space-y-4">
              <Panel className="p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold">Circuit d’approbation</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Validez ou rejetez les demandes soumises par les équipes. Chaque décision est tracée.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer les approbations">
                  {([
                    { k: 'ALL', l: `Toutes (${approvals.length})` },
                    { k: 'PENDING', l: `En attente (${pendingApprovalsCount})` },
                    { k: 'APPROVED', l: 'Approuvées' },
                    { k: 'REJECTED', l: 'Rejetées' },
                  ] as const).map((f) => (
                    <button
                      key={f.k}
                      type="button"
                      onClick={() => setApprovalFilter(f.k)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        approvalFilter === f.k
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel-elevated)]'
                      }`}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>
              </Panel>
              {filteredApprovals.length === 0 ? (
                <Panel className="p-6">
                  <EmptyState
                    title="Aucune demande d’approbation"
                    description="Les demandes nécessitant une validation de la direction apparaîtront ici."
                  />
                </Panel>
              ) : (
                filteredApprovals.map((a) => (
                  <Panel key={a.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-mono-tabular text-[var(--text-secondary)]">
                        {a.reference} · Demandé par {a.requestedBy}
                      </p>
                      <p className="font-medium text-sm text-[var(--text-primary)]">{a.title}</p>
                      <p className="text-xs text-[var(--text-secondary)]">{a.context}</p>
                      {a.decisionBy && (
                        <p className="text-xs text-[var(--accent-text)]">
                          Décision : {APPROVAL_STATUS_LABELS[lang][a.status]} par {a.decisionBy}
                          {a.decisionReason ? ` — « ${a.decisionReason} »` : ''}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <CurrencyText minorUnits={a.amountMinor} className="text-sm font-semibold" />
                      {a.status === 'PENDING' && hasPermission(role, 'approvals', 'approve') ? (
                        <>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={decidingId === a.id}
                            onClick={() => void handleDecide(a, 'APPROVED')}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Approuver</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={decidingId === a.id}
                            onClick={() => {
                              setRejectReason('');
                              setRejectError('');
                              setRejectTarget(a);
                            }}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Rejeter</span>
                          </Button>
                        </>
                      ) : (
                        <StatusText
                          label={APPROVAL_STATUS_LABELS[lang][a.status]}
                          tone={a.status === 'APPROVED' ? 'success' : a.status === 'REJECTED' ? 'danger' : 'warning'}
                        />
                      )}
                    </div>
                  </Panel>
                ))
              )}
            </div>
          )}

          {/* Account creation requests */}
          {tab === 'accountRequests' && canViewAdmin && (
            <Panel className="p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
                <div>
                  <h3 className="font-display text-base font-semibold">Demandes de création de compte</h3>
                  <p className="text-xs text-[var(--text-secondary)]">Les comptes ne sont créés qu’après approbation. Les nouveaux comptes reçoivent le rôle Collaborateur.</p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => void load({ silent: true })} disabled={refreshing}>
                  <RefreshCw className="h-3.5 w-3.5" /><span>Actualiser</span>
                </Button>
              </div>
              {accountRequests.length === 0 ? (
                <EmptyState title="Aucune demande" description="Les nouvelles demandes de compte apparaîtront ici après leur envoi depuis l’écran de connexion." />
              ) : (
                <div className="space-y-3">
                  {accountRequests.map((request) => (
                    <div key={request.id} className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel-elevated)]/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <p className="font-medium text-sm text-[var(--text-primary)]">{request.fullName}</p>
                        {request.username && (
                          <p className="text-xs text-[var(--accent-text)] font-mono">@{request.username}</p>
                        )}
                        <p className="text-xs text-[var(--text-secondary)] break-all">{request.email}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">Reçue le {new Date(request.createdAt).toLocaleString('fr-FR')}</p>
                        {request.status !== 'PENDING' && <StatusText label={request.status === 'APPROVED' ? 'Approuvée' : 'Rejetée'} tone={request.status === 'APPROVED' ? 'success' : 'danger'} />}
                        {request.decisionNote && <p className="text-xs text-[var(--text-secondary)]">Motif : {request.decisionNote}</p>}
                      </div>
                      {request.status === 'PENDING' && canManage && (
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <Button size="sm" variant="primary" disabled={decidingAccountRequestId === request.id} onClick={() => void handleAccountRequestDecision(request, 'APPROVE')}>
                            <CheckCircle2 className="h-3.5 w-3.5" /><span>Approuver</span>
                          </Button>
                          <Button size="sm" variant="danger" disabled={decidingAccountRequestId === request.id} onClick={() => void handleAccountRequestDecision(request, 'REJECT')}>
                            <XCircle className="h-3.5 w-3.5" /><span>Rejeter</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {/* 4. Users & Roles */}
          {tab === 'users' && overview && canViewAdmin && (
            <Panel className="p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
                <div>
                  <h3 className="font-display text-base font-semibold">Utilisateurs &amp; rôles</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    <span className="font-mono-tabular">{overview.users.length}</span> compte(s) enregistré(s) ·{' '}
                    <span className="font-mono-tabular">{overview.users.filter((u) => u.isActive).length}</span> actif(s).
                  </p>
                </div>
                {canManage && (
                  <Button variant="primary" size="sm" onClick={openCreateUser}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Nouveau compte</span>
                  </Button>
                )}
              </div>

              {/* Filters */}
              <div className="grid gap-2.5 sm:grid-cols-12">
                <div className="relative sm:col-span-6">
                  <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Rechercher par nom, e-mail, fonction ou rôle…"
                    className={`${inputCls} pl-9`}
                  />
                </div>
                <select
                  aria-label="Filtrer par rôle"
                  value={userRoleFilter}
                  onChange={(e) => setUserRoleFilter(e.target.value as 'ALL' | RoleKey)}
                  className={`${inputCls} sm:col-span-3`}
                >
                  <option value="ALL">Tous les rôles</option>
                  {(['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'ACCOUNTANT', 'EMPLOYEE'] as RoleKey[]).map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS.fr[r]}</option>
                  ))}
                </select>
                <select
                  aria-label="Filtrer par statut"
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'SUSPENDED')}
                  className={`${inputCls} sm:col-span-3`}
                >
                  <option value="ALL">Tous les statuts</option>
                  <option value="ACTIVE">Actifs</option>
                  <option value="SUSPENDED">Suspendus</option>
                </select>
              </div>

              {filteredUsers.length === 0 ? (
                <EmptyState
                  title="Aucun utilisateur trouvé"
                  description="Modifiez vos filtres ou créez un nouveau compte collaborateur."
                  action={
                    (userSearch || userRoleFilter !== 'ALL' || userStatusFilter !== 'ALL') ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setUserSearch('');
                          setUserRoleFilter('ALL');
                          setUserStatusFilter('ALL');
                        }}
                      >
                        Réinitialiser les filtres
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {filteredUsers.map((u) => {
                    const canEditThisUser = canManage && (u.role !== 'OWNER' || role === 'OWNER');
                    const canManageLifecycle = canManage && u.role !== 'OWNER';
                    return (
                      <div key={u.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5 text-sm">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel-elevated)] font-display text-xs font-bold text-[var(--accent-text)]">
                            {u.avatarInitials || u.fullName.slice(0, 2).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--text-primary)] truncate">
                              {u.fullName}
                              {u.title ? <span className="text-xs font-normal text-[var(--text-secondary)]"> · {u.title}</span> : null}
                            </p>
                            <p className="text-xs text-[var(--text-secondary)] truncate">
                              {u.email} · {formatRoleFr(u.role)}
                              {u.phone ? ` · ${u.phone}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusText label={u.isActive ? 'Actif' : 'Suspendu'} tone={u.isActive ? 'success' : 'danger'} />
                          {canEditThisUser && (
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Modifier le compte"
                              aria-label={`Modifier le compte ${u.fullName}`}
                              onClick={() => openEditUser(u)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canManageLifecycle && (
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Réinitialiser le mot de passe"
                                aria-label={`Réinitialiser le mot de passe de ${u.fullName}`}
                                onClick={() => {
                                  setResetPassword('');
                                  setResetFormError('');
                                  setResetTarget(u);
                                }}
                              >
                                <KeyRound className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={togglingUserId === u.id}
                                onClick={() => {
                                  if (u.isActive) setSuspendUserTarget(u);
                                  else void handleToggleUserConfirmed(u);
                                }}
                              >
                                {u.isActive ? 'Suspendre' : 'Réactiver'}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                                title="Supprimer le compte"
                                aria-label={`Supprimer le compte ${u.fullName}`}
                                onClick={() => {
                                  setDeleteAdminError('');
                                  setDeleteUserTarget(u);
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          )}

          {/* 5. Devices & Sessions */}
          {tab === 'devices' && (
            <Panel className="p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
                <div>
                  <h3 className="font-display text-base font-semibold">Appareils &amp; sessions</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Surveillez les postes Windows, téléphones Android et navigateurs autorisés. La révocation coupe l’accès immédiatement.
                  </p>
                </div>
                <span className="text-xs font-mono-tabular text-[var(--text-secondary)]">
                  {activeSessionsCount} active(s) / {sessions.length}
                </span>
              </div>

              {sessions.length > 0 && (
                <div className="grid gap-2.5 sm:grid-cols-12">
                  <div className="relative sm:col-span-6">
                    <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={sessionSearch}
                      onChange={(e) => setSessionSearch(e.target.value)}
                      placeholder="Rechercher un appareil ou utilisateur…"
                      className={`${inputCls} pl-9`}
                    />
                  </div>
                  <select
                    aria-label="Filtrer par état de session"
                    value={sessionStatusFilter}
                    onChange={(e) => setSessionStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'REVOKED')}
                    className={`${inputCls} sm:col-span-3`}
                  >
                    <option value="ALL">Toutes les sessions</option>
                    <option value="ACTIVE">Actives</option>
                    <option value="REVOKED">Révoquées</option>
                  </select>
                  <select
                    aria-label="Filtrer par plateforme"
                    value={sessionPlatformFilter}
                    onChange={(e) =>
                      setSessionPlatformFilter(e.target.value as 'ALL' | 'WINDOWS_ERP' | 'ANDROID_COMPANION' | 'WEB')
                    }
                    className={`${inputCls} sm:col-span-3`}
                  >
                    <option value="ALL">Toutes plateformes</option>
                    <option value="WINDOWS_ERP">Windows</option>
                    <option value="ANDROID_COMPANION">Android</option>
                    <option value="WEB">Web</option>
                  </select>
                </div>
              )}

              {filteredSessions.length === 0 ? (
                <EmptyState
                  title="Aucune session correspondante"
                  description="Les appareils connectés correspondant à vos filtres apparaîtront ici."
                />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {filteredSessions.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5 text-sm">
                      <div className="flex items-center gap-3 min-w-0">
                        <Smartphone className="h-4 w-4 text-[var(--accent-text)] shrink-0" />
                        <div className="min-w-0">
                          <p className="font-medium text-[var(--text-primary)]">
                            {s.deviceName}
                            {s.isCurrent ? <span className="ml-2 text-xs text-[var(--accent-text)]">· session actuelle</span> : null}
                          </p>
                          <p className="text-xs text-[var(--text-secondary)]">
                            {s.userName} · {PLATFORM_LABELS[s.platform] || s.platform} · Actif le{' '}
                            <span className="font-mono-tabular">{new Date(s.lastActiveAt).toLocaleString('fr-FR')}</span>
                          </p>
                        </div>
                      </div>
                      {s.revokedAt ? (
                        <StatusText label="Révoqué" tone="danger" />
                      ) : (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setRevokeError('');
                            setRevokeTarget(s);
                          }}
                        >
                          Révoquer l’accès
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {/* 6. Backups */}
          {tab === 'backups' && overview && canViewAdmin && (
            <Panel className="p-6 space-y-4">
              <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold">Sauvegardes &amp; continuité</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Sauvegardes complètes de la base de données et des documents joints, avec contrôle d’intégrité vérifiable.
                  </p>
                </div>
                {canManage && (
                  <Button variant="primary" size="sm" className="shrink-0 self-start sm:self-auto" disabled={creatingBackup} onClick={() => void handleBackup()}>
                    <DatabaseBackup className="h-3.5 w-3.5" />
                    <span>{creatingBackup ? 'Création…' : 'Créer une sauvegarde'}</span>
                  </Button>
                )}
              </div>
              {overview.backups.length === 0 ? (
                <EmptyState
                  title="Aucune sauvegarde enregistrée"
                  description="Créez votre première sauvegarde complète pour protéger durablement les données de l’entreprise."
                />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {overview.backups.map((b) => {
                    const check = backupCheckMap[b.fileName];
                    return (
                      <div key={b.fileName} className="flex flex-col gap-3 py-3.5 text-sm xl:flex-row xl:items-center xl:justify-between">
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-mono-tabular text-xs font-medium text-[var(--text-primary)] truncate">{b.fileName}</p>
                          <p className="text-xs text-[var(--text-secondary)] font-mono-tabular">
                            {formatSize(b.sizeBytes)} · Empreinte {b.sha256.slice(0, 12)}… ·{' '}
                            {new Date(b.createdAt).toLocaleString('fr-FR')}
                          </p>
                          {check && (
                            <p className={`text-[11px] font-medium ${check.valid ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                              {check.summary}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={verifyingBackup === b.fileName}
                            onClick={() => void handleVerifyBackup(b.fileName)}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            <span>{verifyingBackup === b.fileName ? 'Vérification…' : 'Vérifier'}</span>
                          </Button>
                          {canManage && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={verifyingBackup === b.fileName}
                              onClick={() => void handleTestRestoreBackup(b.fileName)}
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              <span>Test à blanc</span>
                            </Button>
                          )}
                          {canManage && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  void downloadAuthorizedFile(
                                    `/api/admin/backups/${encodeURIComponent(b.fileName)}/download`,
                                    b.fileName
                                  )
                                }
                              >
                                <Download className="h-3.5 w-3.5" />
                                <span>Télécharger</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => {
                                  setRestoreError('');
                                  setRestoreTarget(b);
                                }}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Restaurer</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                                title="Supprimer la sauvegarde"
                                aria-label={`Supprimer la sauvegarde ${b.fileName}`}
                                onClick={() => {
                                  setDeleteAdminError('');
                                  setDeleteBackupTarget(b);
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          )}

          {/* 7. Audit Log */}
          {tab === 'audit' && overview && canViewAdmin && (
            <Panel className="p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
                <div>
                  <h3 className="font-display text-base font-semibold">Journal d’audit</h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Historique horodaté des opérations sensibles effectuées sur l’application.
                  </p>
                </div>
                <span className="text-xs font-mono-tabular text-[var(--text-secondary)]">
                  {filteredAudit.length} / {overview.auditEvents.length} entrée(s)
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-12">
                <div className="relative sm:col-span-6">
                  <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Filtrer par collaborateur, action ou résumé…"
                    className={`${inputCls} pl-9`}
                  />
                </div>
                <select
                  aria-label="Filtrer par catégorie d’audit"
                  value={auditCategoryFilter}
                  onChange={(e) => setAuditCategoryFilter(e.target.value as AuditCategoryKey)}
                  className={`${inputCls} sm:col-span-3`}
                >
                  <option value="ALL">Toutes catégories</option>
                  <option value="AUTH">Authentification &amp; sessions</option>
                  <option value="USERS">Utilisateurs &amp; rôles</option>
                  <option value="COMPANY">Entreprise &amp; activités</option>
                  <option value="BACKUPS">Sauvegardes</option>
                  <option value="OPERATIONS">Opérations métier</option>
                </select>
                <select
                  aria-label="Filtrer par rôle d’acteur"
                  value={auditRoleFilter}
                  onChange={(e) => setAuditRoleFilter(e.target.value as 'ALL' | RoleKey)}
                  className={`${inputCls} sm:col-span-3`}
                >
                  <option value="ALL">Tous les rôles</option>
                  {(['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'ACCOUNTANT', 'EMPLOYEE'] as RoleKey[]).map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS.fr[r]}</option>
                  ))}
                </select>
              </div>

              {filteredAudit.length === 0 ? (
                <EmptyState
                  title="Aucun événement correspondant"
                  description="Modifiez vos filtres de recherche pour consulter d’autres opérations enregistrées."
                  action={
                    (auditSearch || auditCategoryFilter !== 'ALL' || auditRoleFilter !== 'ALL') ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setAuditSearch('');
                          setAuditCategoryFilter('ALL');
                          setAuditRoleFilter('ALL');
                        }}
                      >
                        Réinitialiser les filtres
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] max-h-[60vh] overflow-y-auto pr-1">
                  {filteredAudit.map((ev) => (
                    <div key={ev.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="text-[var(--text-primary)] font-medium">{ev.summary}</p>
                        <p className="text-[var(--text-secondary)] mt-0.5">
                          {ev.actorName} ({formatRoleFr(ev.actorRole)}) · {AUDIT_ACTION_LABELS[ev.action] || ev.action}
                        </p>
                      </div>
                      <span className="font-mono-tabular text-[var(--text-muted)] shrink-0">
                        {new Date(ev.createdAt).toLocaleString('fr-FR')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {/* 8. Diagnostics / System Health */}
          {tab === 'diagnostics' && canViewAdmin && (
            <Panel className="p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
                <div className="flex items-start gap-3">
                  <ActivityIcon className="h-5 w-5 text-[var(--accent-text)] mt-0.5 shrink-0" />
                  <div>
                    <h3 className="font-display text-base font-semibold">État du système</h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Vérification rapide de la disponibilité du service, de la volumétrie et de la protection des données.
                    </p>
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={() => void loadHealth()} disabled={healthLoading}>
                  <RefreshCw className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
                  <span>{healthLoading ? 'Vérification…' : 'Actualiser'}</span>
                </Button>
              </div>

              {healthLoading && !health ? (
                <LoadingRows count={4} />
              ) : health ? (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/50 p-4">
                      <p className="text-xs text-[var(--text-secondary)]">Disponibilité</p>
                      <p className="mt-1.5">
                        <StatusText label={health.status === 'ok' ? 'Opérationnel' : 'À vérifier'} tone={health.status === 'ok' ? 'success' : 'warning'} />
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">Actif depuis {formatUptime(health.uptimeSeconds)}</p>
                    </div>
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/50 p-4">
                      <p className="text-xs text-[var(--text-secondary)]">Base de données</p>
                      <p className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                        {formatSize(health.dbSizeBytes)}
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">Centralisée &amp; protégée</p>
                    </div>
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/50 p-4">
                      <p className="text-xs text-[var(--text-secondary)]">Documents joints</p>
                      <p className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                        {health.uploadCount} fichier(s)
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-muted)] font-mono-tabular">{formatSize(health.uploadSizeBytes)}</p>
                    </div>
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/50 p-4">
                      <p className="text-xs text-[var(--text-secondary)]">Sessions ouvertes</p>
                      <p className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                        {health.activeSessionsCount}
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">Appareils actifs</p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel-elevated)]/40 p-4 grid gap-3 sm:grid-cols-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Sauvegarde automatique</span>
                      <StatusText
                        label={health.autoBackupEnabled ? `Active (${health.autoBackupIntervalHours} h)` : 'Désactivée'}
                        tone={health.autoBackupEnabled ? 'success' : 'warning'}
                      />
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Sauvegardes disponibles</span>
                      <span className="font-mono-tabular text-[var(--text-primary)]">{health.backupCount}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Dernière sauvegarde</span>
                      <span className="font-mono-tabular text-[var(--text-primary)] truncate">
                        {health.latestBackup ? new Date(health.latestBackup.createdAt).toLocaleString('fr-FR') : 'Aucune'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Dernière vérification</span>
                      <span className="font-mono-tabular text-[var(--text-primary)]">
                        {new Date(health.timestamp).toLocaleTimeString('fr-FR')}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="État indisponible"
                  description="Cliquez sur « Actualiser » pour lancer une vérification."
                />
              )}

              {consistency && (
                <div className="space-y-5 border-t border-[var(--border-subtle)] pt-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <ShieldCheck className="h-5 w-5 text-[var(--accent-text)] mt-0.5 shrink-0" />
                      <div>
                        <h4 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                          Contrôle de cohérence &amp; pré-audit
                        </h4>
                        <p className="text-xs text-[var(--text-secondary)]">
                          Analyse déterministe de la société active : comptabilité SCF, stocks, trésorerie, fiscalité DGI/G50 et sauvegardes.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-xs font-mono-tabular">
                      <span className="text-[var(--success)]">{consistency.summary.okCount} conforme(s)</span>
                      <span className="text-[var(--warning)]">{consistency.summary.warningCount} vigilance(s)</span>
                      <span className="text-[var(--danger)]">{consistency.summary.criticalCount} critique(s)</span>
                    </div>
                  </div>

                  <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/40">
                    {consistency.checks.map((item) => (
                      <div key={item.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="font-medium text-[var(--text-primary)]">{item.title}</span>
                            <span className="text-[11px] text-[var(--text-muted)]">{item.category}</span>
                          </div>
                          <p className="mt-1 text-[var(--text-secondary)] leading-relaxed">{item.detail}</p>
                        </div>
                        <div className="shrink-0 flex items-center gap-3">
                          <StatusText
                            label={
                              item.severity === 'CRITICAL'
                                ? 'Critique'
                                : item.severity === 'WARNING'
                                ? 'Vigilance'
                                : 'Conforme'
                            }
                            tone={
                              item.severity === 'CRITICAL'
                                ? 'danger'
                                : item.severity === 'WARNING'
                                ? 'warning'
                                : 'success'
                            }
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3">
                    <div>
                      <h4 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Couverture comptable &amp; fiscale par pays
                      </h4>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Transparence réglementaire : seule la localisation Algérie (DZ) est implémentée dans le moteur actif ; les autres pays sont préparés en architecture uniquement.
                      </p>
                    </div>
                    <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)]">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[var(--bg-panel-elevated)]/60 text-[var(--text-muted)]">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Pays</th>
                            <th className="px-4 py-2.5 font-medium">Référentiel</th>
                            <th className="px-4 py-2.5 font-medium">Devise</th>
                            <th className="px-4 py-2.5 font-medium text-right">Statut réglementaire</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {consistency.localizationPacks.map((pack) => (
                            <tr key={pack.countryCode} className="bg-[var(--bg-input)]/25">
                              <td className="px-4 py-2.5 font-medium text-[var(--text-primary)]">
                                {pack.countryName} <span className="font-mono-tabular text-[var(--text-muted)]">({pack.countryCode})</span>
                              </td>
                              <td className="px-4 py-2.5 text-[var(--text-secondary)]">{pack.accountingStandard}</td>
                              <td className="px-4 py-2.5 font-mono-tabular text-[var(--text-secondary)]">{pack.defaultCurrency}</td>
                              <td className="px-4 py-2.5 text-right">
                                <StatusText
                                  label={
                                    pack.status === 'IMPLEMENTED_PENDING_CPA_SIGNOFF'
                                      ? 'Implémenté · validation expert-comptable requise'
                                      : 'Architecture uniquement'
                                  }
                                  tone={pack.status === 'IMPLEMENTED_PENDING_CPA_SIGNOFF' ? 'warning' : 'neutral'}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </Panel>
          )}

          {/* 9. Guides d'utilisation */}
          {tab === 'docs' && canViewAdmin && (
            <div className="grid gap-5 xl:grid-cols-12 items-start">
              <Panel className="xl:col-span-4 p-3 space-y-1.5 max-h-[65vh] overflow-y-auto no-print">
                <p className="px-3 py-1.5 text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                  Guides disponibles ({guides.length})
                </p>
                {guides.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-[var(--text-secondary)]">Aucun guide disponible.</p>
                ) : (
                  guides.map((g) => {
                    const active = activeGuide?.id === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => void handleOpenGuide(g.id)}
                        className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel-elevated)]'
                        }`}
                      >
                        <FileText className="h-4 w-4 mt-0.5 shrink-0 text-[var(--accent-text)]" />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium leading-snug">{g.title}</span>
                          <span className="block text-[11px] text-[var(--text-secondary)] mt-0.5">{g.audience}</span>
                        </span>
                      </button>
                    );
                  })
                )}
              </Panel>
              <Panel className="xl:col-span-8 p-6">
                {guideLoading ? (
                  <LoadingRows count={4} />
                ) : activeGuide ? (
                  <article className="space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
                      <div className="space-y-1">
                        <h3 className="font-display text-xl font-semibold text-[var(--text-primary)]">
                          {activeGuide.title}
                        </h3>
                        <p className="text-xs text-[var(--text-secondary)]">{activeGuide.subtitle}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Public : {activeGuide.audience} · Mis à jour : {activeGuide.updatedAt}
                        </p>
                      </div>
                      <Button variant="secondary" size="sm" className="no-print" onClick={() => window.print()}>
                        <Printer className="h-3.5 w-3.5" />
                        <span>Imprimer</span>
                      </Button>
                    </div>
                    <div className="space-y-5">
                      {activeGuide.sections.map((section) => (
                        <section key={section.heading} className="space-y-2">
                          <h4 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                            {section.heading}
                          </h4>
                          {section.paragraphs?.map((p, idx) => (
                            <p key={idx} className="text-sm leading-relaxed text-[var(--text-secondary)]">
                              {p}
                            </p>
                          ))}
                          {section.bullets && section.bullets.length > 0 && (
                            <ul className="space-y-1.5 pl-4 text-sm leading-relaxed text-[var(--text-secondary)] list-disc marker:text-[var(--accent-text)]">
                              {section.bullets.map((b, idx) => (
                                <li key={idx}>{b}</li>
                              ))}
                            </ul>
                          )}
                        </section>
                      ))}
                    </div>
                  </article>
                ) : (
                  <EmptyState
                    title="Sélectionnez un guide"
                    description="Choisissez un guide pratique à gauche pour le consulter ou l’imprimer."
                  />
                )}
              </Panel>
            </div>
          )}
        </div>
      </div>

      {/* --- Modals --- */}
      <Modal
        open={actOpen}
        title={actEditing ? `Modifier l’activité — ${actEditing.displayName}` : 'Nouvelle activité'}
        onClose={() => setActOpen(false)}
      >
        <form onSubmit={handleSaveActivity} className="space-y-4">
          <InlineFormError message={actFormError} />
          <Field label="Nom affiché">
            <input
              required
              value={actName}
              onChange={(e) => setActName(e.target.value)}
              className={inputCls}
              placeholder="Ex. Métallisation"
            />
          </Field>
          <Field label="Description opérationnelle">
            <textarea
              rows={2}
              value={actDesc}
              onChange={(e) => setActDesc(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Couleur d’identification">
            <input
              type="color"
              value={actColor}
              onChange={(e) => setActColor(e.target.value)}
              className="h-10 w-24 rounded-lg border border-[var(--border-strong)] bg-transparent cursor-pointer"
            />
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setActOpen(false)} disabled={savingAct}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={savingAct}>
              {savingAct ? 'Enregistrement…' : actEditing ? 'Enregistrer' : 'Ajouter l’activité'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={userOpen}
        title={editingUser ? `Modifier le compte — ${editingUser.fullName}` : 'Créer un compte collaborateur'}
        onClose={() => setUserOpen(false)}
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <InlineFormError message={userFormError} />
          <Field label="Nom complet">
            <input required value={uName} onChange={(e) => setUName(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Adresse e-mail professionnelle">
            <input type="email" required value={uEmail} onChange={(e) => setUEmail(e.target.value)} className={inputCls} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Rôle">
              <select
                value={uRole}
                disabled={editingUser?.role === 'OWNER'}
                onChange={(e) => setURole(e.target.value as RoleKey)}
                className={inputCls}
              >
                {editingUser?.role === 'OWNER' && <option value="OWNER">Propriétaire</option>}
                {EDITABLE_ROLES.map((rk) => (
                  <option key={rk} value={rk}>{ROLE_LABELS.fr[rk]}</option>
                ))}
              </select>
            </Field>
            <Field label="Fonction">
              <input required value={uTitle} onChange={(e) => setUTitle(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Téléphone (optionnel)">
            <input value={uPhone} onChange={(e) => setUPhone(e.target.value)} className={inputCls} placeholder="0550 00 00 00" />
          </Field>
          {!editingUser && (
            <Field label="Mot de passe initial (8 caractères min.)">
              <input
                type="password"
                minLength={8}
                required
                value={uPassword}
                onChange={(e) => setUPassword(e.target.value)}
                className={inputCls}
              />
            </Field>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setUserOpen(false)} disabled={savingUser}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={savingUser}>
              {savingUser ? 'Enregistrement…' : editingUser ? 'Enregistrer les modifications' : 'Créer le compte'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(suspendUserTarget)}
        title={`Suspendre ${suspendUserTarget?.fullName || ''}`}
        onClose={() => setSuspendUserTarget(null)}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-primary)]">
            Voulez-vous suspendre le compte de <strong>{suspendUserTarget?.fullName}</strong> ({suspendUserTarget?.email}) ?
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            Ses sessions actives sur Windows, Android et Web seront immédiatement révoquées. Vous pourrez réactiver ce compte ultérieurement.
          </p>
          <div className="flex justify-end gap-2.5">
            <Button variant="ghost" onClick={() => setSuspendUserTarget(null)} disabled={Boolean(togglingUserId)}>
              Annuler
            </Button>
            <Button
              variant="danger"
              disabled={Boolean(togglingUserId)}
              onClick={() => suspendUserTarget && void handleToggleUserConfirmed(suspendUserTarget)}
            >
              {togglingUserId ? 'Suspension…' : 'Confirmer la suspension'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(resetTarget)}
        title={`Réinitialiser le mot de passe — ${resetTarget?.fullName || ''}`}
        onClose={() => setResetTarget(null)}
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <InlineFormError message={resetFormError} />
          <p className="text-xs text-[var(--text-secondary)]">
            Toutes les sessions actives de cet utilisateur seront immédiatement fermées après la réinitialisation.
          </p>
          <Field label="Nouveau mot de passe (8 caractères min.)">
            <input
              type="password"
              minLength={8}
              required
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              className={inputCls}
            />
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setResetTarget(null)} disabled={resetting}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={resetting}>
              {resetting ? 'Réinitialisation…' : 'Réinitialiser'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(revokeTarget)}
        title="Révoquer l’accès de l’appareil"
        onClose={() => setRevokeTarget(null)}
      >
        <div className="space-y-4">
          <InlineFormError message={revokeError} />
          <p className="text-sm text-[var(--text-primary)]">
            Voulez-vous vraiment révoquer la session de <strong>{revokeTarget?.deviceName}</strong> ({revokeTarget?.userName}) ?
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            {revokeTarget?.isCurrent
              ? 'Attention : il s’agit de votre session actuelle. Vous devrez vous reconnecter immédiatement.'
              : 'L’appareil devra se reconnecter avec ses identifiants pour accéder à nouveau à REVÊTEMENT.'}
          </p>
          <div className="flex justify-end gap-2.5">
            <Button variant="ghost" onClick={() => setRevokeTarget(null)} disabled={revokingSession}>Annuler</Button>
            <Button variant="danger" disabled={revokingSession} onClick={() => void handleRevokeSessionConfirmed()}>
              {revokingSession ? 'Révocation…' : 'Confirmer la révocation'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(rejectTarget)}
        title={`Rejeter ${rejectTarget?.reference || ''}`}
        onClose={() => setRejectTarget(null)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (rejectTarget) void handleDecide(rejectTarget, 'REJECTED', rejectReason);
          }}
          className="space-y-4"
        >
          <InlineFormError message={rejectError} />
          <Field label="Motif obligatoire du rejet">
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className={inputCls}
            />
          </Field>
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setRejectTarget(null)} disabled={Boolean(decidingId)}>Annuler</Button>
            <Button type="submit" variant="danger" disabled={Boolean(decidingId)}>
              {decidingId ? 'Envoi…' : 'Confirmer le rejet'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteActTarget)}
        title="Supprimer l’activité"
        itemLabel={deleteActTarget?.displayName || ''}
        warning="Les activités déjà utilisées dans des chantiers historiques ne peuvent pas être supprimées — désactivez-les pour préserver l’historique."
        error={deleteActError}
        loading={deletingAct}
        onCancel={() => setDeleteActTarget(null)}
        onConfirm={handleDeleteActivity}
      />

      <Modal open={Boolean(restoreTarget)} title="Restaurer une sauvegarde" onClose={() => setRestoreTarget(null)}>
        <div className="space-y-4">
          <InlineFormError message={restoreError} />
          <p className="text-sm text-[var(--text-primary)]">
            Voulez-vous restaurer l’ensemble des données depuis{' '}
            <span className="font-mono-tabular font-semibold">{restoreTarget?.fileName}</span> ?
          </p>
          <p className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning)]">
            Attention : les données enregistrées après cette date seront remplacées. Un instantané de sécurité préalable est créé automatiquement après vérification d’intégrité.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRestoreTarget(null)} disabled={restoring}>Annuler</Button>
            <Button variant="danger" onClick={() => void handleRestoreBackup()} disabled={restoring}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{restoring ? 'Restauration…' : 'Confirmer la restauration'}</span>
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteUserTarget)}
        title="Supprimer le compte"
        itemLabel={deleteUserTarget ? `${deleteUserTarget.fullName} (${deleteUserTarget.email})` : ''}
        warning="Les comptes liés à des chantiers ou tâches ne peuvent pas être supprimés — utilisez « Suspendre » pour préserver l’historique."
        error={deleteAdminError}
        loading={deletingAdmin}
        onCancel={() => setDeleteUserTarget(null)}
        onConfirm={handleDeleteUser}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteBackupTarget)}
        title="Supprimer la sauvegarde"
        itemLabel={deleteBackupTarget?.fileName || ''}
        warning="Cette archive de sauvegarde et ses documents copiés associés seront supprimés. La dernière sauvegarde valide reste protégée."
        error={deleteAdminError}
        loading={deletingAdmin}
        onCancel={() => setDeleteBackupTarget(null)}
        onConfirm={handleDeleteBackup}
      />
    </div>
  );
}
