import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Briefcase,
  CalendarRange,
  Users,
  Wallet,
  Boxes,
  UserCheck,
  Truck,
  FolderArchive,
  BarChart3,
  Settings,
  Search,
  Plus,
  Bell,
  LogOut,
  Wifi,
  WifiOff,
  RefreshCw,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  FileSignature,
  AlertTriangle,
  ChevronDown,
  ClipboardCheck,
  Scale,
  Receipt,
  Building2,
} from 'lucide-react';
import {
  ApiError,
  apiRequest,
  setMemoryCsrfToken,
  setMemoryToken,
  setUnauthorizedHandler,
} from './api/client';
import { hasPermission } from './domain/rbac';
import { filterActiveUnreadNotifications } from './domain/reminders';
import { computeRetryDelayMs, isOperationDueForRetry } from './domain/sync';
import {
  type AdminDeepLinkTab,
  type AppNavModule,
  ENTERPRISE_NAV_GROUPS,
  parseModuleDeepLink,
} from './domain/navigation';
import type { FinanceTabKey } from './components/modules/FinanceModule';
import { ROLE_LABELS, UI_LABELS } from './i18n/strings';
import type {
  LanguageCode,
  ModuleResource,
  NotificationItem,
  OutboxOperation,
  PendingPhotoItem,
  SyncConflictRecord,
  UserNotificationPreferences,
  UserProfile,
} from './types/domain';
import { dispatchDesktopNotifications, evaluateOfflineReminders } from './services/desktopNotifications';
import {
  clearOfflineCacheForLogout,
  getOrCreateDeviceId,
  loadCachedUser,
  loadLastSyncAt,
  loadOfflineSnapshot,
  loadOutboxSync,
  loadPendingPhotos,
  mergeIncrementalPullSnapshot,
  saveCachedUser,
  saveLastSyncAt,
  saveOutbox,
  savePendingPhotos,
  type OfflineSnapshot,
} from './services/offlineStore';
import { AccountModal } from './components/AccountModal';
import { AuthScreen } from './components/AuthScreen';
import { ContextPanel, type ContextSelection } from './components/ContextPanel';
import { GlobalSearch } from './components/GlobalSearch';
import { QuickCreate } from './components/QuickCreate';
import { SyncCenterModal } from './components/SyncCenterModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { AccessDeniedState, Button, LoadingRows } from './components/ui/Primitives';
import { DashboardModule } from './components/modules/DashboardModule';

const ProjectsModule = lazy(() => import('./components/modules/ProjectsModule').then((m) => ({ default: m.ProjectsModule })));
const CrmModule = lazy(() => import('./components/modules/CrmModule').then((m) => ({ default: m.CrmModule })));
const FinanceModule = lazy(() => import('./components/modules/FinanceModule').then((m) => ({ default: m.FinanceModule })));
const StockModule = lazy(() => import('./components/modules/StockModule').then((m) => ({ default: m.StockModule })));
const PlanningModule = lazy(() => import('./components/modules/PlanningModule').then((m) => ({ default: m.PlanningModule })));
const HrModule = lazy(() => import('./components/modules/HrModule').then((m) => ({ default: m.HrModule })));
const AssetsModule = lazy(() => import('./components/modules/AssetsModule').then((m) => ({ default: m.AssetsModule })));
const DocumentsModule = lazy(() => import('./components/modules/DocumentsModule').then((m) => ({ default: m.DocumentsModule })));
const ReportsModule = lazy(() => import('./components/modules/ReportsModule').then((m) => ({ default: m.ReportsModule })));
const AdminModule = lazy(() => import('./components/modules/AdminModule').then((m) => ({ default: m.AdminModule })));
const ContractsModule = lazy(() => import('./components/modules/ContractsModule').then((m) => ({ default: m.ContractsModule })));
const NotificationsModule = lazy(() => import('./components/modules/NotificationsModule').then((m) => ({ default: m.NotificationsModule })));

type NavModule = AppNavModule;

function readStoredTheme(): 'dark' {
  // REVÊTEMENT uses one consistent dark visual system across all modules.
  // Ignore any legacy light-theme preference saved by older versions.
  return 'dark';
}

export default function App() {
  const [bootState, setBootState] = useState<'checking' | 'ready' | 'offline'>('checking');
  const [bootError, setBootError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [lang] = useState<LanguageCode>('fr');
  const [theme] = useState<'dark'>(readStoredTheme);

  const [deepLink] = useState(() =>
    typeof window !== 'undefined' ? parseModuleDeepLink(window.location.search) : { module: null, recordId: null, embedAndroid: false }
  );
  const embedAndroid = deepLink.embedAndroid;

  const [activeModule, setActiveModule] = useState<NavModule>(deepLink.module || 'dashboard');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(deepLink.recordId);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminDeepLinkTab | undefined>(deepLink.adminTab);
  const [financeInitialTab, setFinanceInitialTab] = useState<FinanceTabKey>('invoices');
  const [companies, setCompanies] = useState<Array<{ id: string; name: string; isActive: boolean }>>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>('default');
  const [activeCompanyProfile, setActiveCompanyProfile] = useState<{
    id: string;
    name: string;
    logoDataUrl: string;
    enabledModules: string[];
  } | null>(null);
  const [companySwitchKey, setCompanySwitchKey] = useState<number>(0);
  const [quickTrigger, setQuickTrigger] = useState<string | null>(null);
  const [contextSel, setContextSel] = useState<ContextSelection | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const syncInFlightRef = useRef(false);

  // Persistent multi-device offline & sync state tracking
  const [isOffline, setIsOffline] = useState(false);
  const [outbox, setOutbox] = useState<OutboxOperation[]>(() => loadOutboxSync());
  const [pendingPhotos, setPendingPhotos] = useState<PendingPhotoItem[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictRecord[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(() => loadLastSyncAt());

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('revetement_theme', theme);
    } catch {
      // ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('revetement_lang', lang);
    } catch {
      // ignore storage quota errors
    }
  }, [lang]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (e.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Hydrate persistent pending photos on mount and listen to cross-module enqueue events
  useEffect(() => {
    void loadPendingPhotos().then(setPendingPhotos);
    const onOutboxUpdated = () => {
      setOutbox(loadOutboxSync());
      void loadPendingPhotos().then(setPendingPhotos);
      if (navigator.onLine && !isOffline) {
        void runFullSync();
      }
    };
    window.addEventListener('rvt:outbox-updated', onOutboxUpdated);
    return () => window.removeEventListener('rvt:outbox-updated', onOutboxUpdated);
  }, [isOffline]);

  // Track real browser connectivity and auto-sync upon reconnect
  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      if (user) {
        void runFullSync();
      } else {
        void checkServerStatus();
      }
    };
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [user]);

  async function checkServerStatus() {
    setBootState('checking');
    setBootError(null);
    try {
      const res = await apiRequest<{
        setupRequired: boolean;
        authenticated: boolean;
        sessionExpired?: boolean;
        user: UserProfile | null;
        csrfToken?: string | null;
      }>('/api/auth/status', { timeoutMs: 10_000 });
      setSetupRequired(res.setupRequired);
      setMemoryCsrfToken(res.csrfToken ?? null);
      if (res.authenticated && res.user) {
        setUser(res.user);
        saveCachedUser(res.user);
        setSessionNotice(null);
      } else {
        setUser(null);
        setSessionNotice(
          res.sessionExpired
            ? 'Votre session a expiré ou a été révoquée. Veuillez vous reconnecter.'
            : null
        );
      }
      setIsOffline(false);
      setBootState('ready');
    } catch (err) {
      const cached = loadCachedUser();
      if (cached) {
        // Honest offline boot into cached workspace with local reminders
        setUser(cached);
        setIsOffline(true);
        setBootState('ready');
        const snap = await loadOfflineSnapshot();
        const localAlerts = evaluateOfflineReminders(snap);
        setNotifications([...snap.notifications, ...localAlerts]);
        return;
      }
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Impossible de joindre le serveur REVÊTEMENT.';
      setBootError(msg);
      setIsOffline(true);
      setBootState('offline');
    }
  }

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      clearOfflineCacheForLogout();
      setSessionNotice('Votre session a expiré ou a été révoquée. Veuillez vous reconnecter.');
      setContextSel(null);
    });
    void checkServerStatus();
    return () => setUnauthorizedHandler(null);
  }, []);

  async function runFullSync(opts?: { manual?: boolean }) {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    setSyncing(true);
    try {
      const deviceId = getOrCreateDeviceId();
      const currentOutbox = loadOutboxSync();
      const nowMs = Date.now();
      const dueOps = currentOutbox.filter((op) =>
        opts?.manual ? op.state !== 'CONFLICT' && op.state !== 'SYNCED' : isOperationDueForRetry(op, nowMs)
      );

      // 1. Push queued offline operations with idempotency keys and conflict detection
      let nextOutbox = [...currentOutbox];
      if (dueOps.length > 0) {
        const pushRes = await apiRequest<{
          results: Array<{
            idempotencyKey: string;
            status: 'SYNCED' | 'DUPLICATE' | 'CONFLICT' | 'FORBIDDEN' | 'POLICY_REJECTED' | 'ERROR';
            entityId?: string;
            version?: number;
            error?: string;
            conflictId?: string;
          }>;
        }>('/api/sync/push', {
          method: 'POST',
          body: JSON.stringify({
            deviceId,
            operations: dueOps.map((op) => ({
              idempotencyKey: op.idempotencyKey,
              entityType: op.entityType,
              endpoint: op.endpoint,
              method: op.method,
              payload: op.payload,
              clientRecordId: op.clientRecordId,
              expectedVersion: op.expectedVersion,
              baseSnapshot: op.baseSnapshot,
              label: op.label,
            })),
          }),
        });
        const resultMap = new Map(pushRes.results.map((r) => [r.idempotencyKey, r]));
        const updated: OutboxOperation[] = [];
        for (const op of currentOutbox) {
          const r = resultMap.get(op.idempotencyKey);
          if (!r) {
            updated.push(op);
            continue;
          }
          if (r.status === 'SYNCED' || r.status === 'DUPLICATE') {
            continue; // Safely remove from outbox
          }
          if (r.status === 'CONFLICT') {
            updated.push({
              ...op,
              state: 'CONFLICT',
              attempts: op.attempts + 1,
              conflictId: r.conflictId,
              errorMessage: r.error || 'Conflit multi-appareils à résoudre.',
            });
            continue;
          }
          const attempts = op.attempts + 1;
          const nextDelay = computeRetryDelayMs(attempts);
          updated.push({
            ...op,
            state: 'FAILED',
            attempts,
            nextRetryAt: new Date(Date.now() + nextDelay).toISOString(),
            errorMessage: r.error || 'Échec de synchronisation.',
          });
        }
        nextOutbox = updated;
        saveOutbox(nextOutbox);
        setOutbox(nextOutbox);
      }

      // 2. Upload pending captured photos (idempotent via clientDocumentId)
      const currentPhotos = await loadPendingPhotos();
      if (currentPhotos.length > 0) {
        const remainingPhotos: PendingPhotoItem[] = [];
        for (const p of currentPhotos) {
          try {
            await apiRequest('/api/documents', {
              method: 'POST',
              body: JSON.stringify({
                clientDocumentId: p.clientDocumentId,
                title: p.title,
                category: p.category,
                fileName: p.fileName,
                mimeType: p.mimeType,
                contentBase64: p.contentBase64,
                linkedType: p.linkedType,
                linkedId: p.linkedId,
                linkedLabel: p.linkedLabel,
                accessLevel: p.accessLevel,
                description: p.description,
              }),
            });
          } catch (err) {
            remainingPhotos.push({
              ...p,
              attempts: p.attempts + 1,
              state: 'FAILED',
              errorMessage: err instanceof Error ? err.message : 'Échec envoi photo.',
            });
          }
        }
        await savePendingPhotos(remainingPhotos);
        setPendingPhotos(remainingPhotos);
      }

      // 3. Incremental pull for multi-device freshness & offline reminders
      const since = loadLastSyncAt();
      const pullRes = await apiRequest<{
        serverTime: string;
        incremental: boolean;
        changes: Partial<OfflineSnapshot>;
      }>(`/api/sync/pull${since ? `?since=${encodeURIComponent(since)}` : ''}`);
      await mergeIncrementalPullSnapshot(pullRes.incremental, pullRes.changes, pullRes.serverTime);
      saveLastSyncAt(pullRes.serverTime);
      setLastSyncAt(pullRes.serverTime);

      // 4. Refresh notifications, preferences & open conflicts
      const [list, prefs, conflictsRes] = await Promise.all([
        apiRequest<NotificationItem[]>('/api/notifications'),
        apiRequest<UserNotificationPreferences>('/api/notifications/preferences').catch(() => null),
        apiRequest<SyncConflictRecord[]>('/api/sync/conflicts').catch(() => []),
      ]);
      setNotifications(list);
      setSyncConflicts(Array.isArray(conflictsRes) ? conflictsRes : []);
      setIsOffline(false);
      await dispatchDesktopNotifications(list, prefs, (targetModule) => {
        navigateTo(targetModule);
      });
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        setIsOffline(true);
        const snap = await loadOfflineSnapshot();
        const localAlerts = evaluateOfflineReminders(snap);
        setNotifications([...snap.notifications, ...localAlerts]);
      }
    } finally {
      syncInFlightRef.current = false;
      setSyncing(false);
    }
  }

  useEffect(() => {
    if (!user) return;
    if (isOffline) {
      void loadOfflineSnapshot().then((snap) => {
        const localAlerts = evaluateOfflineReminders(snap);
        setNotifications([...snap.notifications, ...localAlerts]);
      });
      return;
    }
    void runFullSync();
    const loadCompanyShell = () => {
      void apiRequest<{
        activeCompanyId: string;
        companies: Array<{ id: string; name: string; isActive: boolean }>;
      }>('/api/companies')
        .then((res) => {
          setActiveCompanyId(res.activeCompanyId || 'default');
          setCompanies(Array.isArray(res.companies) ? res.companies : []);
        })
        .catch(() => {});
      void apiRequest<{
        id: string;
        name: string;
        logoDataUrl: string;
        enabledModules: string[];
      }>('/api/companies/current')
        .then((profile) => {
          setActiveCompanyProfile(profile);
        })
        .catch(() => {});
    };
    loadCompanyShell();
    const onCompanyUpdated = () => {
      loadCompanyShell();
      setCompanySwitchKey((k) => k + 1);
    };
    window.addEventListener('rvt:company-updated', onCompanyUpdated);
    const timer = window.setInterval(() => {
      void runFullSync();
    }, 60_000);
    return () => {
      window.removeEventListener('rvt:company-updated', onCompanyUpdated);
      window.clearInterval(timer);
    };
  }, [user, isOffline]);

  async function handleSwitchCompany(nextCompanyId: string) {
    if (!nextCompanyId || nextCompanyId === activeCompanyId || isOffline) return;
    try {
      const res = await apiRequest<{ activeCompanyId: string }>('/api/companies/switch', {
        method: 'POST',
        body: JSON.stringify({ companyId: nextCompanyId }),
      });
      setActiveCompanyId(res.activeCompanyId);
      setContextSel(null);
      setCompanySwitchKey((k) => k + 1);
      window.dispatchEvent(new CustomEvent('rvt:company-updated', { detail: { companyId: res.activeCompanyId } }));
      await runFullSync({ manual: true });
    } catch {
      // keep current active company on authorization or network failure
    }
  }

  async function handleLogout() {
    setProfileOpen(false);
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setMemoryToken(null);
    setMemoryCsrfToken(null);
    clearOfflineCacheForLogout();
    setUser(null);
    setActiveCompanyProfile(null);
    setCompanies([]);
    setSessionNotice(null);
    setContextSel(null);
    setActiveModule('dashboard');
  }

  async function handleFlushOutbox() {
    if (isOffline) return;
    await runFullSync({ manual: true });
  }

  function handleDismissOp(idempotencyKey: string) {
    const next = loadOutboxSync().filter((o) => o.idempotencyKey !== idempotencyKey);
    saveOutbox(next);
    setOutbox(next);
  }

  async function handleDismissPhoto(clientDocumentId: string) {
    const next = (await loadPendingPhotos()).filter((p) => p.clientDocumentId !== clientDocumentId);
    await savePendingPhotos(next);
    setPendingPhotos(next);
  }

  async function handleResolveConflict(
    conflictId: string,
    resolution: 'KEEP_LOCAL' | 'KEEP_SERVER' | 'MERGE_SAFE',
    mergedPayload?: Record<string, unknown>
  ) {
    await apiRequest(`/api/sync/conflicts/${conflictId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution, mergedPayload }),
    });
    // Remove matching conflict entry from local outbox if present
    const nextOutbox = loadOutboxSync().filter((op) => op.conflictId !== conflictId);
    saveOutbox(nextOutbox);
    setOutbox(nextOutbox);
    await runFullSync({ manual: true });
  }

  function navigateTo(module: ModuleResource, recordId?: string) {
    if (module === 'approvals') {
      setAdminInitialTab('approvals');
      setActiveModule('admin');
      setSidebarOpen(false);
      return;
    }
    if (module === 'calendar' || module === 'notes') {
      setActiveModule('planning');
      setSelectedRecordId(null);
      setSidebarOpen(false);
      return;
    }
    setAdminInitialTab(undefined);
    setActiveModule(module as NavModule);
    setSelectedRecordId(recordId || null);
    setSidebarOpen(false);
  }

  if (bootState === 'checking') {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center p-8">
        <div className="w-full max-w-md space-y-5 text-center">
          <div className="flex flex-col items-center gap-2">
            <img src="/icon.svg" alt="REVÊTEMENT" className="h-12 w-12 rounded-2xl shadow-lg" />
            <span className="font-display text-lg font-bold tracking-[0.18em] text-[var(--accent-text)]">
              REVÊTEMENT
            </span>
          </div>
          <LoadingRows count={3} />
          <p className="text-xs text-[var(--text-secondary)]">
            Vérification de la connexion au serveur…
          </p>
        </div>
      </div>
    );
  }

  if (bootState === 'offline') {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-8 shadow-2xl space-y-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--warning-soft)] text-[var(--warning)]">
            <WifiOff className="h-6 w-6" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-xl font-semibold">
              Serveur inaccessible
            </h1>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              {bootError ||
                'Impossible d’établir une connexion sécurisée avec le serveur central.'}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Vérifiez votre connexion réseau (Wi-Fi / 4G) et assurez-vous que le serveur de l’entreprise est en ligne.
            </p>
          </div>
          <Button
            variant="primary"
            onClick={() => void checkServerStatus()}
            className="w-full"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Réessayer la connexion</span>
          </Button>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        setupRequired={setupRequired}
        initialNotice={sessionNotice}
        onAuthenticated={(authenticatedUser) => {
          setUser(authenticatedUser);
          saveCachedUser(authenticatedUser);
          setSetupRequired(false);
          setSessionNotice(null);
          setLastSyncAt(new Date().toISOString());
        }}
      />
    );
  }

  const t = UI_LABELS[lang];
  const unreadNotifs = filterActiveUnreadNotifications(notifications).length;
  const failedCount = outbox.filter((o) => o.state === 'FAILED').length + pendingPhotos.filter((p) => p.state === 'FAILED').length;
  const conflictCount = syncConflicts.length + outbox.filter((o) => o.state === 'CONFLICT').length;
  const pendingCount = outbox.filter((o) => o.state === 'PENDING').length + pendingPhotos.filter((p) => p.state === 'PENDING').length;

  const syncStatus = isOffline
    ? { label: 'Mode hors ligne', color: 'text-[var(--warning)]', Icon: WifiOff }
    : syncing
    ? { label: 'Synchronisation…', color: 'text-[var(--accent-text)]', Icon: RefreshCw }
    : conflictCount > 0
    ? { label: `Conflit (${conflictCount})`, color: 'text-[var(--danger)]', Icon: AlertTriangle }
    : failedCount > 0
    ? { label: `Échec (${failedCount})`, color: 'text-[var(--danger)]', Icon: AlertTriangle }
    : pendingCount > 0
    ? { label: `${pendingCount} ${t.pendingOps}`, color: 'text-[var(--warning)]', Icon: Wifi }
    : { label: 'Synchronisé', color: 'text-[var(--success)]', Icon: Wifi };

  const SyncIcon = syncStatus.Icon;

  const navIconMap: Record<string, React.FC<{ className?: string }>> = {
    dashboard: LayoutDashboard,
    finance: Wallet,
    accounting: Scale,
    tax: Receipt,
    crm: Users,
    contracts: FileSignature,
    projects: Briefcase,
    planning: CalendarRange,
    stock: Boxes,
    assets: Truck,
    hr: UserCheck,
    reports: BarChart3,
    notifications: Bell,
    documents: FolderArchive,
    approvals: ClipboardCheck,
    admin: Settings,
  };

  const enabledModuleSet = activeCompanyProfile?.enabledModules?.length
    ? new Set([...activeCompanyProfile.enabledModules, 'dashboard', 'admin', 'notifications'])
    : null;

  const navGroups = ENTERPRISE_NAV_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    items: group.items.map((item) => {
      const isAdminItem = item.id === 'admin';
      const canAdmin = hasPermission(user.role, 'admin', 'view');
      const moduleAllowedByCompany =
        !enabledModuleSet || isAdminItem || item.target === 'notifications' || enabledModuleSet.has(item.target);
      return {
        id: item.id,
        key: item.target as NavModule,
        label: isAdminItem ? (canAdmin ? t.nav.admin : 'Activités') : item.label,
        Icon: navIconMap[item.id] || LayoutDashboard,
        adminTab: isAdminItem ? (canAdmin ? 'company' : 'activities') : item.adminTab,
        financeTab: item.financeTab,
        visible:
          moduleAllowedByCompany &&
          (isAdminItem
            ? canAdmin || hasPermission(user.role, 'activities', 'view')
            : hasPermission(user.role, item.permissionResource, 'view')),
      };
    }),
  }));

  const renderModule = () => {
    const canView =
      activeModule === 'admin'
        ? hasPermission(user.role, 'activities', 'view')
        : hasPermission(user.role, activeModule, 'view');

    if (!canView) {
      return <AccessDeniedState />;
    }

    switch (activeModule) {
      case 'dashboard':
        return (
          <DashboardModule
            userFirstName={user.fullName.split(' ')[0]}
            userFullName={user.fullName}
            role={user.role}
            lang={lang}
            syncLabel={syncStatus.label}
            unreadCount={unreadNotifs}
            onNavigate={navigateTo}
            onQuickAction={(mod, action) => {
              navigateTo(mod);
              setQuickTrigger(`${mod}:${action}`);
            }}
            onSelectContext={setContextSel}
          />
        );
      case 'projects':
        return (
          <ProjectsModule
            role={user.role}
            lang={lang}
            initialSelectedId={selectedRecordId}
            openCreateTrigger={quickTrigger === 'projects:new'}
            onClearTrigger={() => setQuickTrigger(null)}
          />
        );
      case 'crm':
        return (
          <CrmModule
            role={user.role}
            openCreateTrigger={quickTrigger === 'crm:new'}
            onClearTrigger={() => setQuickTrigger(null)}
          />
        );
      case 'finance':
        return (
          <FinanceModule
            role={user.role}
            lang={lang}
            initialTab={financeInitialTab}
            openCreateTrigger={quickTrigger === 'finance:new-invoice'}
            onClearTrigger={() => setQuickTrigger(null)}
          />
        );
      case 'stock':
        return <StockModule role={user.role} />;
      case 'planning':
        return (
          <PlanningModule
            role={user.role}
            lang={lang}
            openCreateTrigger={
              quickTrigger === 'planning:new-task'
                ? 'task'
                : quickTrigger === 'planning:new-event'
                ? 'event'
                : null
            }
            onClearTrigger={() => setQuickTrigger(null)}
          />
        );
      case 'hr':
        return <HrModule role={user.role} />;
      case 'assets':
        return (
          <AssetsModule
            role={user.role}
            openCreateTrigger={quickTrigger === 'assets:new'}
            onClearTrigger={() => setQuickTrigger(null)}
          />
        );
      case 'notifications':
        return <NotificationsModule role={user.role} onNavigate={navigateTo} onNotificationsChanged={setNotifications} />;
      case 'contracts':
        return <ContractsModule role={user.role} />;
      case 'documents':
        return <DocumentsModule role={user.role} />;
      case 'reports':
        return <ReportsModule />;
      case 'admin':
        return <AdminModule role={user.role} lang={lang} initialTab={adminInitialTab} />;
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col relative isolate">
      {/* Global ERP Command Header — Clean, single-row, adapts cleanly in Android embedded mode */}
      <header className={`sticky top-0 z-30 flex ${embedAndroid ? 'h-14' : 'h-[76px]'} items-center justify-between gap-2 sm:gap-4 border-b border-[var(--border-subtle)] dark:border-white/[0.07] bg-[var(--bg-nav-glass)] dark:bg-[#0b090e]/85 backdrop-blur-2xl shadow-sm dark:shadow-[0_18px_55px_-35px_rgba(148,27,75,.75)] px-2.5 sm:px-4 lg:px-7 no-print`}>
        <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
          {!embedAndroid && (
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="Ouvrir le menu de navigation"
              className="lg:hidden flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer shrink-0"
            >
              {sidebarOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className="flex items-center gap-2 sm:gap-2.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <img
              src={activeCompanyProfile?.logoDataUrl || '/icon.svg'}
              alt=""
              className="h-6 w-6 sm:h-7 sm:w-7 rounded-lg shrink-0 object-contain"
            />
            <span className="font-display text-xs sm:text-base font-extrabold tracking-[0.1em] sm:tracking-[0.17em] text-[var(--text-primary)] dark:bg-gradient-to-r dark:from-white dark:via-[#f3dce7] dark:to-[#d875a1] dark:bg-clip-text dark:text-transparent max-w-[160px] sm:max-w-[240px] truncate">
              {activeCompanyProfile?.name?.trim() || t.brand}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="hidden md:flex w-full max-w-lg items-center justify-between gap-2.5 rounded-2xl border border-[var(--border-subtle)] dark:border-white/[0.08] bg-[var(--bg-input)] dark:bg-white/[0.035] px-4 py-2.5 text-xs text-[var(--text-secondary)] hover:border-[var(--accent-hover)]/60 transition-all cursor-pointer"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Search className="h-4 w-4 shrink-0" />
            <span className="truncate">{t.searchPlaceholder}</span>
          </span>
          <kbd className="hidden lg:inline-flex items-center rounded border border-[var(--border-strong)] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)] shrink-0">
            Ctrl K
          </kbd>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Recherche globale"
            className="md:hidden flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer"
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-2.5 sm:px-3.5 text-xs font-semibold text-[var(--accent-on)] hover:bg-[var(--accent-hover)] whitespace-nowrap cursor-pointer shadow-sm transition-all active:scale-[0.985]"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">{t.quickCreate}</span>
          </button>

          <div className="hidden xl:flex">
            <PWAInstallButton compact label="Installer" />
          </div>

          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                setProfileOpen(false);
              }}
              aria-label="Notifications"
              className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Bell className="h-4 w-4" />
              {unreadNotifs > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-bold text-[var(--accent-on)] tabular-nums">
                  {unreadNotifs}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-nav)] p-3 shadow-2xl z-50">
                <p className="px-2 pb-2 text-xs font-semibold text-[var(--text-primary)]">Notifications récentes</p>
                <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                  {notifications.slice(0, 6).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        navigateTo(n.linkedModule);
                      }}
                      className="w-full p-2.5 text-left hover:bg-[var(--bg-panel)] rounded-lg cursor-pointer"
                    >
                      <p className="text-xs font-medium text-[var(--text-primary)]">{n.title}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-secondary)] line-clamp-2">{n.summary}</p>
                    </button>
                  ))}
                  {notifications.length === 0 && (
                    <p className="p-4 text-center text-xs text-[var(--text-secondary)]">Aucune notification</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    navigateTo('notifications');
                  }}
                  className="mt-2 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] py-2 text-xs font-medium text-[var(--accent-text)] hover:border-[var(--accent-hover)] cursor-pointer"
                >
                  Ouvrir le centre d’alertes
                </button>
              </div>
            )}
          </div>

          <div className="relative pl-0 sm:pl-1" ref={profileRef}>
            <button
              type="button"
              onClick={() => {
                setProfileOpen((v) => !v);
                setNotifOpen(false);
              }}
              aria-label="Menu utilisateur"
              className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] p-1 sm:px-2 sm:py-1 hover:border-[var(--border-strong)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent-text)]">
                {user.avatarInitials}
              </span>
              <span className="hidden lg:flex flex-col items-start leading-tight text-left">
                <span className="text-xs font-medium text-[var(--text-primary)] max-w-[140px] truncate">
                  {user.fullName}
                </span>
                <span className="text-[11px] text-[var(--text-secondary)]">{ROLE_LABELS[lang][user.role]}</span>
              </span>
              <ChevronDown className="hidden lg:block h-3.5 w-3.5 text-[var(--text-muted)]" />
            </button>

            {profileOpen && (
              <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-nav)] p-2 shadow-2xl z-50 space-y-1">
                <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
                  <p className="text-xs font-semibold text-[var(--text-primary)] truncate">{user.fullName}</p>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">{user.email}</p>
                  <p className="mt-1 text-[11px] text-[var(--accent-text)]">{ROLE_LABELS[lang][user.role]}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    setAccountOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  <span>Mon compte &amp; mot de passe</span>
                </button>
                {hasPermission(user.role, 'admin', 'view') && (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      setAdminInitialTab('company');
                      setActiveModule('admin');
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                  >
                    <Settings className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>Administration</span>
                  </button>
                )}
                <div className="border-t border-[var(--border-subtle)] pt-1">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>{t.logout}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace Frame */}
      <div className="flex flex-1 min-h-0 dark:bg-[radial-gradient(ellipse_at_48%_0%,rgba(126,25,68,.10),transparent_48%)]">
        {/* Left Grouped Workspace Navigation (hidden in embedded Android WebView mode) */}
        {!embedAndroid && (
          <aside
            className={`${
              sidebarOpen ? 'fixed inset-y-[76px] left-0 z-40 flex shadow-2xl' : 'hidden lg:flex lg:sticky lg:top-[76px] lg:h-[calc(100vh-76px)]'
            } ${
              sidebarCollapsed ? 'lg:w-[72px]' : 'w-64'
            } shrink-0 flex-col border-r border-[var(--border-subtle)] dark:border-white/[0.065] bg-[var(--bg-nav)] dark:bg-gradient-to-b dark:from-[#120d15]/95 dark:via-[#0e0b11]/95 dark:to-[#09080c]/95 dark:shadow-[18px_0_60px_-42px_rgba(148,27,75,.65)] overflow-y-auto overscroll-contain px-3.5 py-5 transition-[width] duration-300 no-print`}
          >
            {!sidebarCollapsed && (
              <div className="mb-5 space-y-2.5">
                <div className="rounded-2xl border border-[var(--border-subtle)] dark:border-white/[0.07] bg-[var(--bg-panel-elevated)] dark:bg-gradient-to-br dark:from-[#341326]/70 dark:via-[#1a111b]/70 dark:to-[#100d14]/70 px-4 py-3.5 dark:shadow-[inset_0_1px_0_rgba(255,255,255,.045),0_14px_30px_-24px_rgba(148,27,75,.7)]">
                  <p className="mb-1.5 text-[10px] font-bold tracking-[0.18em] text-[var(--accent-text)] dark:text-[#d98bad] truncate">
                    {activeCompanyProfile?.name?.trim() || 'REVÊTEMENT'}
                  </p>
                  <p className="text-[10px] font-medium leading-relaxed tracking-[0.11em] text-[var(--text-secondary)] dark:text-[var(--text-muted)]">
                    {activeCompanyProfile?.name?.trim() && activeCompanyProfile.name.trim().toUpperCase() !== 'REVÊTEMENT'
                      ? 'PROPULSÉ PAR REVÊTEMENT ERP'
                      : 'PEINTURE • DÉCORATION • PROTECTION'}
                  </p>
                </div>
                {companies.length > 1 && (
                  <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-2 text-[11px] text-[var(--text-secondary)]">
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                    <select
                      aria-label="Société active"
                      value={activeCompanyId}
                      onChange={(e) => void handleSwitchCompany(e.target.value)}
                      disabled={isOffline}
                      className="w-full bg-transparent text-xs font-medium text-[var(--text-primary)] outline-none cursor-pointer disabled:opacity-60"
                    >
                      {companies.map((c) => (
                        <option key={c.id} value={c.id} className="bg-[var(--bg-nav)] text-[var(--text-primary)]">
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}

            <div className="flex-1 space-y-4">
              {navGroups.map((group) => {
                const visibleItems = group.items.filter((it) => it.visible);
                if (visibleItems.length === 0) return null;
                return (
                  <div key={group.id} className="space-y-1">
                    {!sidebarCollapsed && (
                      <p className="px-3 pb-1 text-[9px] font-bold uppercase tracking-[0.18em] text-[var(--text-muted)] dark:text-[#8f7d8a]">
                        {group.label}
                      </p>
                    )}
                    {visibleItems.map(({ id, key, adminTab, financeTab, label, Icon }) => {
                      const active =
                        id === 'approvals'
                          ? activeModule === 'admin' && adminInitialTab === 'approvals'
                          : id === 'admin'
                          ? activeModule === 'admin' && adminInitialTab !== 'approvals'
                          : id === 'accounting' || id === 'tax'
                          ? activeModule === 'finance' && financeInitialTab === financeTab
                          : id === 'finance'
                          ? activeModule === 'finance' && financeInitialTab !== 'accounting' && financeInitialTab !== 'tax'
                          : activeModule === key;
                      return (
                        <button
                          key={id}
                          type="button"
                          title={sidebarCollapsed ? label : undefined}
                          onClick={() => {
                            if (financeTab) {
                              setFinanceInitialTab(financeTab);
                            }
                            setAdminInitialTab(adminTab);
                            setActiveModule(key);
                            setSelectedRecordId(null);
                            setSidebarOpen(false);
                          }}
                          className={`flex w-full items-center ${
                            sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3'
                          } rounded-[14px] py-2.5 text-[13px] font-semibold transition-all duration-200 whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] dark:bg-gradient-to-r dark:from-[#6f163d]/55 dark:via-[#40152d]/35 dark:to-transparent dark:text-[#f3a6c5] ring-1 ring-inset ring-[var(--accent)]/25 dark:ring-[#bd4d7e]/25 dark:shadow-[0_8px_28px_-18px_rgba(190,55,112,.8)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          {!sidebarCollapsed && <span className="truncate">{label}</span>}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            <div className="hidden lg:flex pt-4 mt-4 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setSidebarCollapsed((v) => !v)}
                title="Réduire / déplier la barre latérale (Ctrl+B)"
                aria-label={sidebarCollapsed ? 'Déplier la barre latérale' : 'Réduire la barre latérale'}
                className={`flex w-full items-center ${
                  sidebarCollapsed ? 'justify-center' : 'justify-between px-3'
                } rounded-xl py-2 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)] cursor-pointer transition-colors`}
              >
                {!sidebarCollapsed && <span>Réduire</span>}
                {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </button>
            </div>
          </aside>
        )}

        {/* Mobile sidebar backdrop */}
        {!embedAndroid && sidebarOpen && (
          <button
            type="button"
            aria-label="Fermer le menu"
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 top-[76px] z-30 bg-black/50 backdrop-blur-[1px] lg:hidden cursor-pointer"
          />
        )}

        {/* Primary Work Surface */}
        <main className={`flex-1 min-w-0 overflow-y-auto ${embedAndroid ? 'p-3 sm:p-4 pb-8' : 'p-4 sm:p-6 lg:p-9 xl:p-10'}`}>
          {isOffline && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-4 py-2.5 text-xs text-[var(--text-primary)]">
              <span className="flex items-center gap-2">
                <WifiOff className="h-4 w-4 text-[var(--warning)] shrink-0" />
                <span>
                  Mode hors ligne — données locales, aucune synchronisation en cours. Les actions financières, validations et mouvements de stock exigent le serveur.
                </span>
              </span>
              <button
                type="button"
                onClick={() => setSyncModalOpen(true)}
                className="font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                Voir la file ({pendingCount + failedCount + conflictCount})
              </button>
            </div>
          )}
          <Suspense key={`${companySwitchKey}:${activeCompanyId}`} fallback={<LoadingRows count={5} />}>{renderModule()}</Suspense>
        </main>

        {/* Right Contextual Detail Panel */}
        <ContextPanel selection={contextSel} onClose={() => setContextSel(null)} />
      </div>

      {/* Concise Status Footer (real connection & outbox state only; hidden in embedded Android mode) */}
      {!embedAndroid && (
      <footer className="flex h-10 items-center justify-between gap-4 border-t border-[var(--border-subtle)] dark:border-white/[0.07] bg-[var(--bg-nav)] dark:bg-[#0b090e]/90 backdrop-blur-xl px-4 lg:px-7 text-[11px] text-[var(--text-secondary)] no-print">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setSyncModalOpen(true)}
            className={`inline-flex items-center gap-1.5 font-medium ${syncStatus.color} cursor-pointer hover:underline`}
          >
            <SyncIcon className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncStatus.label}</span>
          </button>
          <span className="hidden sm:inline text-[var(--text-muted)]">
            {t.lastSync} :{' '}
            <span className="font-mono-tabular">
              {lastSyncAt
                ? new Date(lastSyncAt).toLocaleTimeString('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '—'}
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={() => void handleFlushOutbox()}
          disabled={syncing || isOffline}
          className="inline-flex items-center gap-1.5 hover:text-[var(--accent-text)] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
          <span>{t.syncNow}</span>
        </button>
      </footer>
      )}

      <SyncCenterModal
        open={syncModalOpen}
        isOffline={isOffline}
        syncing={syncing}
        lastSyncAt={lastSyncAt}
        outbox={outbox}
        pendingPhotos={pendingPhotos}
        conflicts={syncConflicts}
        onClose={() => setSyncModalOpen(false)}
        onSyncNow={() => void handleFlushOutbox()}
        onDismissOutboxOp={handleDismissOp}
        onDismissPhoto={(id) => void handleDismissPhoto(id)}
        onResolveConflict={handleResolveConflict}
      />

      <AccountModal open={accountOpen} user={user} onClose={() => setAccountOpen(false)} />
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} onNavigate={navigateTo} />
      <QuickCreate
        open={createOpen}
        role={user.role}
        onClose={() => setCreateOpen(false)}
        onSelect={(mod, act) => {
          navigateTo(mod);
          setQuickTrigger(`${mod}:${act}`);
        }}
      />
      <OfflineIndicator />
    </div>
  );
}
