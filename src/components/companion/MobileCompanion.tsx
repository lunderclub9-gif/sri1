import React, { useEffect, useState } from 'react';
import {
  Home,
  Bell,
  CalendarDays,
  CheckSquare,
  User,
  StickyNote,
  ShieldCheck,
  Wifi,
  WifiOff,
  RefreshCw,
  Plus,
  Monitor,
  CheckCircle2,
  XCircle,
  LogOut,
  ArrowLeft,
  Trash2,
  LayoutGrid,
  Briefcase,
  FileSignature,
  Users,
  Wallet,
  Boxes,
  UserCheck,
  Truck,
  FolderArchive,
  BarChart3,
  Settings,
  ChevronRight,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { enqueueUniqueOperation, generateIdempotencyKey } from '../../domain/sync';
import { canSeeCompanyFinancials, hasPermission } from '../../domain/rbac';
import { APPROVAL_STATUS_LABELS, ROLE_LABELS, TASK_STATUS_LABELS } from '../../i18n/strings';
import type {
  ApprovalItem,
  CalendarEvent,
  LanguageCode,
  ModuleResource,
  NoteItem,
  NotificationItem,
  OutboxOperation,
  TaskItem,
  TaskStatus,
  UserProfile,
} from '../../types/domain';
import { Button, ConfirmDeleteModal, CurrencyText, Field, Panel, StatusText, inputCls } from '../ui/Primitives';
import { PWAInstallButton } from '../PWAInstallButton';
import { ProjectsModule } from '../modules/ProjectsModule';
import { ContractsModule } from '../modules/ContractsModule';
import { CrmModule } from '../modules/CrmModule';
import { FinanceModule } from '../modules/FinanceModule';
import { StockModule } from '../modules/StockModule';
import { HrModule } from '../modules/HrModule';
import { AssetsModule } from '../modules/AssetsModule';
import { DocumentsModule } from '../modules/DocumentsModule';
import { ReportsModule } from '../modules/ReportsModule';
import { AdminModule } from '../modules/AdminModule';
import { NotificationsModule } from '../modules/NotificationsModule';

type MobileTab =
  | 'home'
  | 'notifications'
  | 'calendar'
  | 'tasks'
  | 'modules'
  | 'profile'
  | 'approvals'
  | 'notes'
  | 'projects'
  | 'contracts'
  | 'crm'
  | 'finance'
  | 'stock'
  | 'hr'
  | 'assets'
  | 'documents'
  | 'reports'
  | 'admin';

const ERP_MODULE_TABS = new Set<MobileTab>([
  'projects',
  'contracts',
  'crm',
  'finance',
  'stock',
  'hr',
  'assets',
  'documents',
  'reports',
  'admin',
]);

const TAB_TITLES: Record<MobileTab, string> = {
  home: 'REVÊTEMENT',
  notifications: 'Alertes & Règles',
  calendar: 'Agenda',
  tasks: 'Tâches',
  modules: 'Modules ERP',
  profile: 'Profil & Sync',
  approvals: 'Approbations',
  notes: 'Notes terrain',
  projects: 'Chantiers',
  contracts: 'Contrats',
  crm: 'Clients & CRM',
  finance: 'Finance',
  stock: 'Stock & Achats',
  hr: 'RH & Congés',
  assets: 'Parc & Matériel',
  documents: 'Documents',
  reports: 'Rapports',
  admin: 'Administration',
};

export function MobileCompanion({
  user,
  lang,
  isOffline,
  outbox,
  lastSyncAt,
  onToggleOffline,
  onEnqueue,
  onFlushOutbox,
  onSwitchToDesktop,
  onLogout,
}: {
  user: UserProfile;
  lang: LanguageCode;
  isOffline: boolean;
  outbox: OutboxOperation[];
  lastSyncAt: string;
  onToggleOffline: () => void;
  onEnqueue: (op: OutboxOperation) => void;
  onFlushOutbox: () => Promise<void>;
  onSwitchToDesktop: () => void;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<MobileTab>('home');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Forms
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteVis, setNoteVis] = useState<'SHARED' | 'PRIVATE'>('SHARED');
  const [evTitle, setEvTitle] = useState('');
  const [evStart, setEvStart] = useState('2026-12-30T09:30');
  const [evLoc, setEvLoc] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'note' | 'event'; id: string; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [notifRulesView, setNotifRulesView] = useState(false);

  async function refreshAll() {
    if (isOffline) return;
    try {
      const [ntfs, evs, tsks, nts, aprs] = await Promise.all([
        apiRequest<NotificationItem[]>('/api/notifications'),
        apiRequest<CalendarEvent[]>('/api/calendar'),
        apiRequest<TaskItem[]>('/api/tasks'),
        apiRequest<NoteItem[]>('/api/notes'),
        hasPermission(user.role, 'approvals', 'view')
          ? apiRequest<ApprovalItem[]>('/api/approvals')
          : Promise.resolve([]),
      ]);
      setNotifications(ntfs);
      setEvents(evs);
      setTasks(tsks);
      setNotes(nts);
      setApprovals(aprs);
    } catch {
      // Keep cached data visible when network momentarily fails
    }
  }

  useEffect(() => {
    refreshAll();
  }, [isOffline]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const pendingApprovals = approvals.filter((a) => a.status === 'PENDING');
  const openTasks = tasks.filter((t) => t.status !== 'DONE');
  const urgentTask = openTasks.find((t) => t.priority === 'URGENT' || t.status === 'BLOCKED') || openTasks[0];
  const firstName = user.fullName.split(' ')[0];

  async function handleTaskStatus(task: TaskItem, nextStatus: TaskStatus) {
    setError(null);
    const idempotencyKey = generateIdempotencyKey('task');
    const op: OutboxOperation = {
      idempotencyKey,
      entityType: 'TASK_STATUS',
      method: 'PATCH',
      endpoint: `/api/tasks/${task.id}`,
      payload: { status: nextStatus },
      label: `Statut tâche « ${task.title} » → ${TASK_STATUS_LABELS[lang][nextStatus]}`,
      state: 'PENDING',
      attempts: 0,
      errorMessage: null,
      createdAt: new Date().toISOString(),
    };

    if (isOffline) {
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus, syncState: 'PENDING' } : t))
      );
      onEnqueue(op);
      setNotice('Hors ligne : mise à jour placée en file d’attente (En attente).');
      return;
    }

    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        idempotencyKey,
        body: JSON.stringify({ status: nextStatus }),
      });
      setNotice('Statut confirmé par le serveur.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur mise à jour tâche.');
    }
  }

  async function handleCreateNote(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const idempotencyKey = generateIdempotencyKey('note');
    const payload = { title: noteTitle, body: noteBody, visibility: noteVis, linkedType: 'NONE' };

    if (isOffline) {
      const tempNote: NoteItem = {
        id: `local-${idempotencyKey}`,
        title: noteTitle,
        body: noteBody,
        visibility: noteVis,
        linkedType: 'NONE',
        linkedId: null,
        linkedLabel: null,
        imageUrl: null,
        authorId: user.id,
        authorName: user.fullName,
        updatedAt: new Date().toISOString(),
        syncState: 'PENDING',
      };
      setNotes((prev) => [tempNote, ...prev]);
      onEnqueue({
        idempotencyKey,
        entityType: 'NOTE_CREATE',
        method: 'POST',
        endpoint: '/api/notes',
        payload,
        label: `Note « ${noteTitle} »`,
        state: 'PENDING',
        attempts: 0,
        errorMessage: null,
        createdAt: new Date().toISOString(),
      });
      setNoteTitle('');
      setNoteBody('');
      setNotice('Note enregistrée en brouillon hors ligne (En attente de synchronisation).');
      return;
    }

    try {
      await apiRequest('/api/notes', {
        method: 'POST',
        idempotencyKey,
        body: JSON.stringify(payload),
      });
      setNoteTitle('');
      setNoteBody('');
      setNotice('Note synchronisée.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur enregistrement note.');
    }
  }

  async function handleCreateEvent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const idempotencyKey = generateIdempotencyKey('ev');
    const payload = { title: evTitle, startAt: evStart, location: evLoc };

    if (isOffline) {
      setEvents((prev) => [
        {
          id: `local-${idempotencyKey}`,
          title: evTitle,
          description: '',
          startAt: evStart,
          endAt: evStart,
          location: evLoc,
          projectId: null,
          projectName: null,
          participants: user.fullName,
          reminderMinutes: 30,
          createdBy: user.fullName,
          syncState: 'PENDING',
        },
        ...prev,
      ]);
      onEnqueue({
        idempotencyKey,
        entityType: 'CALENDAR_EVENT_CREATE',
        method: 'POST',
        endpoint: '/api/calendar',
        payload,
        label: `Événement « ${evTitle} »`,
        state: 'PENDING',
        attempts: 0,
        errorMessage: null,
        createdAt: new Date().toISOString(),
      });
      setEvTitle('');
      setEvLoc('');
      setNotice('Événement mis en file d’attente avec clé anti-doublon.');
      return;
    }

    try {
      await apiRequest('/api/calendar', {
        method: 'POST',
        idempotencyKey,
        body: JSON.stringify(payload),
      });
      setEvTitle('');
      setEvLoc('');
      setNotice('Événement ajouté et visible sur l’ERP Bureau.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur ajout événement.');
    }
  }

  async function handleApprovalDecision(item: ApprovalItem, decision: 'APPROVED' | 'REJECTED') {
    setError(null);
    // Spec 8.3: Approvals MUST require authoritative server confirmation — never pretend approved offline!
    if (isOffline) {
      setError('Une approbation exige une connexion active et une confirmation serveur immédiate.');
      return;
    }
    try {
      await apiRequest(`/api/approvals/${item.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reason: decision === 'REJECTED' ? 'Rejeté depuis le Compagnon Mobile' : 'Approuvé depuis le Compagnon Mobile',
        }),
      });
      setNotice(`Décision serveur enregistrée : ${item.reference}.`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Décision refusée.');
    }
  }

  async function markNotificationRead(id: string) {
    if (isOffline) return;
    await apiRequest(`/api/notifications/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isRead: true }),
    });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    if (isOffline) {
      setDeleteError('La suppression nécessite une connexion active.');
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      const path = deleteTarget.kind === 'note' ? `/api/notes/${deleteTarget.id}` : `/api/calendar/${deleteTarget.id}`;
      await apiRequest(path, { method: 'DELETE' });
      setDeleteTarget(null);
      setNotice(deleteTarget.kind === 'note' ? 'Note supprimée.' : 'Événement supprimé.');
      await refreshAll();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  // Silence unused lint helper reference check
  void enqueueUniqueOperation;

  const isErpTab = ERP_MODULE_TABS.has(tab);
  const isSubTab = isErpTab || tab === 'approvals' || tab === 'notes' || tab === 'profile';

  function navigateFromNotification(mod: ModuleResource, recordId?: string) {
    setSelectedRecordId(recordId || null);
    setNotifRulesView(false);
    if (mod === 'dashboard') {
      setTab('home');
      return;
    }
    if (mod === 'planning') {
      setTab('tasks');
      return;
    }
    if (mod === 'activities') {
      setTab('admin');
      return;
    }
    setTab(mod as MobileTab);
  }

  const moduleEntries: Array<{
    key: MobileTab;
    label: string;
    subtitle: string;
    Icon: React.FC<{ className?: string }>;
    allowed: boolean;
    category: 'operations' | 'gestion' | 'system';
  }> = [
    {
      key: 'projects',
      label: 'Projets & Chantiers',
      subtitle: 'Phases, activités, qualité, docs',
      Icon: Briefcase,
      allowed: hasPermission(user.role, 'projects', 'view'),
      category: 'operations',
    },
    {
      key: 'contracts',
      label: 'Contrats & Accords',
      subtitle: 'Échéances, renouvellements',
      Icon: FileSignature,
      allowed: hasPermission(user.role, 'contracts', 'view'),
      category: 'operations',
    },
    {
      key: 'crm',
      label: 'Clients & Fournisseurs',
      subtitle: 'Répertoire CRM & pièces jointes',
      Icon: Users,
      allowed: hasPermission(user.role, 'crm', 'view'),
      category: 'operations',
    },
    {
      key: 'approvals',
      label: 'Approbations',
      subtitle: `${pendingApprovals.length} en attente`,
      Icon: ShieldCheck,
      allowed: hasPermission(user.role, 'approvals', 'view'),
      category: 'operations',
    },
    {
      key: 'notes',
      label: 'Notes terrain',
      subtitle: `${notes.length} note(s) · hors ligne`,
      Icon: StickyNote,
      allowed: true,
      category: 'operations',
    },
    {
      key: 'finance',
      label: 'Finance & Facturation',
      subtitle: 'Devis, factures, paiements',
      Icon: Wallet,
      allowed: hasPermission(user.role, 'finance', 'view'),
      category: 'gestion',
    },
    {
      key: 'stock',
      label: 'Stock & Achats',
      subtitle: 'Produits, seuils, commandes',
      Icon: Boxes,
      allowed: hasPermission(user.role, 'stock', 'view'),
      category: 'gestion',
    },
    {
      key: 'hr',
      label: 'RH & Congés',
      subtitle: 'Employés, contrats, absences',
      Icon: UserCheck,
      allowed: hasPermission(user.role, 'hr', 'view'),
      category: 'gestion',
    },
    {
      key: 'assets',
      label: 'Parc & Matériel',
      subtitle: 'Véhicules, CT, maintenance',
      Icon: Truck,
      allowed: hasPermission(user.role, 'assets', 'view'),
      category: 'gestion',
    },
    {
      key: 'documents',
      label: 'Documents & Archive',
      subtitle: 'Versions, aperçu, expirations',
      Icon: FolderArchive,
      allowed: hasPermission(user.role, 'documents', 'view'),
      category: 'gestion',
    },
    {
      key: 'reports',
      label: 'Rapports & Exports',
      subtitle: 'Excel (.xlsx), CSV, PDF',
      Icon: BarChart3,
      allowed: hasPermission(user.role, 'reports', 'view'),
      category: 'system',
    },
    {
      key: 'admin',
      label: 'Administration',
      subtitle: 'Entreprise, utilisateurs, sauvegardes',
      Icon: Settings,
      allowed: hasPermission(user.role, 'activities', 'view'),
      category: 'system',
    },
    {
      key: 'profile',
      label: 'Profil & Synchronisation',
      subtitle: 'Compte, mode hors ligne, PWA',
      Icon: User,
      allowed: true,
      category: 'system',
    },
  ];

  const handleBackFromSubTab = () => {
    setSelectedRecordId(null);
    if (isErpTab || tab === 'profile') {
      setTab('modules');
    } else {
      setTab('home');
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Compact Sticky Mobile Top Bar (<= 56px to respect 15% mobile sticky cap) */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-nav)]/95 px-4 backdrop-blur-md no-print">
        <div className="flex items-center gap-2 min-w-0">
          {isSubTab && (
            <button
              type="button"
              onClick={handleBackFromSubTab}
              aria-label="Retour"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <span className={`font-display text-sm font-bold truncate ${tab === 'home' ? 'tracking-[0.12em] text-[var(--accent-text)]' : 'text-[var(--text-primary)]'}`}>
            {TAB_TITLES[tab]}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className={`inline-flex items-center gap-1 text-xs font-medium ${isOffline ? 'text-[var(--warning)]' : 'text-[var(--success)]'}`}>
            {isOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
            <span>{isOffline ? 'Hors ligne' : 'En ligne'}</span>
          </span>
          <button
            type="button"
            onClick={onSwitchToDesktop}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
          >
            <Monitor className="h-3.5 w-3.5" />
            <span>ERP Bureau</span>
          </button>
        </div>
      </header>

      {/* Scrollable Mobile Content Canvas */}
      <main className={`mx-auto w-full flex-1 px-4 py-5 pb-24 space-y-5 ${isErpTab || notifRulesView ? 'max-w-4xl' : 'max-w-2xl'}`}>
        {notice && (
          <div role="status" className="rounded-xl border border-[var(--success)]/40 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success)]">
            {notice}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]">
            {error}
          </div>
        )}
        {outbox.length > 0 && (
          <Panel className="p-3.5 flex items-center justify-between gap-3 border-[var(--warning)]/40">
            <span className="text-xs text-[var(--warning)]">
              {outbox.length} action(s) en attente de synchronisation
            </span>
            <Button size="sm" variant="secondary" disabled={isOffline} onClick={onFlushOutbox}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Envoyer</span>
            </Button>
          </Panel>
        )}
        {isOffline && isErpTab && (
          <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-4 py-3 text-xs text-[var(--warning)]">
            Mode hors ligne actif : les opérations ERP (finance, stock, contrats, administration) exigent une connexion serveur active. Les tâches, notes et événements restent disponibles hors ligne.
          </div>
        )}

        {/* HOME / COMPANY SUMMARY (Spec 2.8 & 4.5) */}
        {tab === 'home' && (
          <div className="space-y-5">
            <div className="space-y-1">
              <h1 className="font-display text-2xl font-semibold">Bonjour, {firstName}</h1>
              <p className="text-xs text-[var(--text-secondary)]">
                {ROLE_LABELS[lang][user.role]} · Synchronisé {new Date(lastSyncAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => setTab('tasks')}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5 text-left min-h-[82px] cursor-pointer"
              >
                <p className="font-display text-xl font-semibold tabular-nums text-[var(--accent-text)]">{openTasks.length}</p>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Tâches ouvertes</p>
              </button>
              <button
                type="button"
                onClick={() => setTab('calendar')}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5 text-left min-h-[82px] cursor-pointer"
              >
                <p className="font-display text-xl font-semibold tabular-nums text-[var(--text-primary)]">{events.length}</p>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Événements</p>
              </button>
              <button
                type="button"
                onClick={() => setTab('approvals')}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5 text-left min-h-[82px] cursor-pointer"
              >
                <p className="font-display text-xl font-semibold tabular-nums text-[var(--warning)]">{pendingApprovals.length}</p>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Approbations</p>
              </button>
            </div>

            {/* Priority Card */}
            {urgentTask && (
              <Panel className="p-4 space-y-2">
                <p className="text-xs font-medium text-[var(--warning)]">Priorité du jour</p>
                <p className="font-medium text-sm text-[var(--text-primary)]">{urgentTask.title}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {urgentTask.projectName || 'Général'} · Échéance {urgentTask.dueDate}
                </p>
                <div className="pt-1 flex gap-2">
                  <Button size="sm" variant="primary" onClick={() => setTab('tasks')}>
                    Traiter la tâche
                  </Button>
                </div>
              </Panel>
            )}

            {/* Quick links to Approvals & Notes (Spec 4.8) */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setTab('approvals')}
                className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 text-left min-h-[64px] hover:border-[var(--accent)] cursor-pointer"
              >
                <ShieldCheck className="h-5 w-5 text-[var(--accent-text)] shrink-0" />
                <div>
                  <p className="text-sm font-medium">Approbations</p>
                  <p className="text-xs text-[var(--text-secondary)]">{pendingApprovals.length} en attente</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setTab('notes')}
                className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 text-left min-h-[64px] hover:border-[var(--accent)] cursor-pointer"
              >
                <StickyNote className="h-5 w-5 text-[var(--accent-text)] shrink-0" />
                <div>
                  <p className="text-sm font-medium">Notes</p>
                  <p className="text-xs text-[var(--text-secondary)]">{notes.length} note(s)</p>
                </div>
              </button>
            </div>

            {/* Agenda Preview (next 3 events per Spec 2.8) */}
            <Panel className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold">Prochains rendez-vous</h2>
                <button type="button" onClick={() => setTab('calendar')} className="text-xs text-[var(--accent-text)] cursor-pointer">
                  Voir tout
                </button>
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                {events.slice(0, 3).map((ev) => (
                  <div key={ev.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{ev.title}</p>
                      <p className="truncate text-xs text-[var(--text-secondary)]">{ev.location}</p>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)] shrink-0">
                      {ev.startAt.slice(5, 16).replace('T', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            </Panel>

            {canSeeCompanyFinancials(user.role) && (
              <Panel className="p-4">
                <p className="text-xs text-[var(--text-secondary)]">Synthèse entreprise réservée à votre rôle</p>
                <p className="mt-1 text-sm text-[var(--text-primary)]">
                  Accès complet à la finance et aux marges disponible sur l’ERP Bureau.
                </p>
              </Panel>
            )}
          </div>
        )}

        {/* NOTIFICATIONS */}
        {tab === 'notifications' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-display text-xl font-semibold">Alertes &amp; rappels</h1>
              <Button
                size="sm"
                variant={notifRulesView ? 'primary' : 'secondary'}
                onClick={() => setNotifRulesView((v) => !v)}
              >
                {notifRulesView ? 'Liste rapide' : 'Centre complet & règles'}
              </Button>
            </div>
            {notifRulesView && !isOffline ? (
              <NotificationsModule role={user.role} onNavigate={navigateFromNotification} />
            ) : (
              <Panel className="divide-y divide-[var(--border-subtle)]">
                {notifications.length === 0 ? (
                  <p className="px-4 py-6 text-center text-sm text-[var(--text-secondary)]">Aucune notification</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        void markNotificationRead(n.id);
                      }}
                      className="w-full px-4 py-3.5 text-left hover:bg-[var(--bg-panel-elevated)]/40 space-y-1 cursor-pointer min-h-[44px]"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className={`text-sm font-medium ${n.isRead ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'}`}>
                          {n.title}
                        </span>
                        <StatusText label={n.isRead ? 'Lue' : n.priority} tone={n.isRead ? 'neutral' : n.priority === 'URGENT' ? 'danger' : 'accent'} />
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {n.sensitive ? `${n.summary} (contenu masqué sur écran verrouillé)` : n.summary}
                      </p>
                    </button>
                  ))
                )}
              </Panel>
            )}
          </div>
        )}

        {/* CALENDAR */}
        {tab === 'calendar' && (
          <div className="space-y-5">
            <h1 className="font-display text-xl font-semibold">Agenda</h1>
            {hasPermission(user.role, 'calendar', 'create') && (
              <Panel className="p-4">
                <form onSubmit={handleCreateEvent} className="space-y-3">
                  <Field label="Nouvel événement (sync anti-doublon)">
                    <input required value={evTitle} onChange={(e) => setEvTitle(e.target.value)} className={inputCls} placeholder="Ex. Point chantier Rouiba" />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Date / heure"><input type="datetime-local" required value={evStart} onChange={(e) => setEvStart(e.target.value)} className={inputCls} /></Field>
                    <Field label="Lieu"><input value={evLoc} onChange={(e) => setEvLoc(e.target.value)} className={inputCls} /></Field>
                  </div>
                  <Button type="submit" variant="primary" className="w-full min-h-[44px]">
                    <Plus className="h-4 w-4" />
                    <span>{isOffline ? 'Mettre en attente' : 'Planifier'}</span>
                  </Button>
                </form>
              </Panel>
            )}
            <Panel className="divide-y divide-[var(--border-subtle)]">
              {events.map((ev) => (
                <div key={ev.id} className="px-4 py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-sm">{ev.title}</p>
                    <div className="flex items-center gap-2 shrink-0">
                      {ev.syncState === 'PENDING' && <StatusText label="En attente" tone="warning" />}
                      {ev.syncState !== 'PENDING' && hasPermission(user.role, 'calendar', 'delete') && (
                        <button
                          type="button"
                          aria-label={`Supprimer ${ev.title}`}
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget({ kind: 'event', id: ev.id, label: ev.title });
                          }}
                          className="rounded-lg p-1.5 text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {ev.startAt.replace('T', ' ').slice(0, 16)} · {ev.location || 'Lieu non précisé'}
                  </p>
                </div>
              ))}
            </Panel>
          </div>
        )}

        {/* TASKS */}
        {tab === 'tasks' && (
          <div className="space-y-4">
            <h1 className="font-display text-xl font-semibold">Tâches</h1>
            <div className="space-y-3">
              {tasks.map((t) => (
                <Panel key={t.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium text-sm">{t.title}</p>
                      <p className="text-xs text-[var(--text-secondary)]">{t.projectName || 'Général'} · Échéance {t.dueDate}</p>
                    </div>
                    <StatusText
                      label={t.syncState === 'PENDING' ? 'En attente' : TASK_STATUS_LABELS[lang][t.status]}
                      tone={t.syncState === 'PENDING' || t.status === 'BLOCKED' ? 'warning' : t.status === 'DONE' ? 'success' : 'accent'}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(['IN_PROGRESS', 'BLOCKED', 'DONE'] as TaskStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={t.status === st}
                        onClick={() => handleTaskStatus(t, st)}
                        className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40 cursor-pointer"
                      >
                        {TASK_STATUS_LABELS[lang][st]}
                      </button>
                    ))}
                  </div>
                </Panel>
              ))}
            </div>
          </div>
        )}

        {/* APPROVALS */}
        {tab === 'approvals' && (
          <div className="space-y-4">
            <h1 className="font-display text-xl font-semibold">Approbations</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Les approbations exigent une confirmation serveur en ligne. Elles ne sont jamais validées hors ligne.
            </p>
            {approvals.length === 0 ? (
              <Panel className="p-6 text-center text-sm text-[var(--text-secondary)]">
                Aucune approbation accessible pour votre rôle.
              </Panel>
            ) : (
              approvals.map((a) => (
                <Panel key={a.id} className="p-4 space-y-3">
                  <div>
                    <p className="text-xs font-mono-tabular text-[var(--text-secondary)]">{a.reference} · {a.requestedBy}</p>
                    <p className="font-medium text-sm mt-0.5">{a.title}</p>
                    <p className="text-xs text-[var(--text-secondary)] mt-1">{a.context}</p>
                    <CurrencyText minorUnits={a.amountMinor} className="mt-2 block text-base font-semibold text-[var(--accent-text)]" />
                  </div>
                  {a.status === 'PENDING' && hasPermission(user.role, 'approvals', 'approve') ? (
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="primary" className="min-h-[44px]" onClick={() => handleApprovalDecision(a, 'APPROVED')}>
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Approuver</span>
                      </Button>
                      <Button variant="danger" className="min-h-[44px]" onClick={() => handleApprovalDecision(a, 'REJECTED')}>
                        <XCircle className="h-4 w-4" />
                        <span>Rejeter</span>
                      </Button>
                    </div>
                  ) : (
                    <StatusText label={APPROVAL_STATUS_LABELS[lang][a.status]} tone={a.status === 'APPROVED' ? 'success' : a.status === 'REJECTED' ? 'danger' : 'warning'} />
                  )}
                </Panel>
              ))
            )}
          </div>
        )}

        {/* NOTES */}
        {tab === 'notes' && (
          <div className="space-y-4">
            <h1 className="font-display text-xl font-semibold">Notes terrain</h1>
            <Panel className="p-4">
              <form onSubmit={handleCreateNote} className="space-y-3">
                <Field label="Titre"><input required value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} className={inputCls} /></Field>
                <Field label="Observation"><textarea required rows={3} value={noteBody} onChange={(e) => setNoteBody(e.target.value)} className={inputCls} /></Field>
                <Field label="Visibilité">
                  <select value={noteVis} onChange={(e) => setNoteVis(e.target.value as 'SHARED' | 'PRIVATE')} className={inputCls}>
                    <option value="SHARED">Partagée avec l’équipe</option>
                    <option value="PRIVATE">Privée</option>
                  </select>
                </Field>
                <Button type="submit" variant="primary" className="w-full min-h-[44px]">
                  {isOffline ? 'Enregistrer en brouillon hors ligne' : 'Enregistrer la note'}
                </Button>
              </form>
            </Panel>
            <div className="space-y-3">
              {notes.map((n) => (
                <Panel key={n.id} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-sm">{n.title}</p>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusText label={n.syncState === 'PENDING' ? 'En attente' : n.visibility === 'PRIVATE' ? 'Privée' : 'Partagée'} tone={n.syncState === 'PENDING' ? 'warning' : 'neutral'} />
                      {n.syncState !== 'PENDING' &&
                        hasPermission(user.role, 'notes', 'delete') &&
                        (n.authorId === user.id || user.role === 'OWNER' || user.role === 'ADMIN') && (
                          <button
                            type="button"
                            aria-label={`Supprimer ${n.title}`}
                            onClick={() => {
                              setDeleteError('');
                              setDeleteTarget({ kind: 'note', id: n.id, label: n.title });
                            }}
                            className="rounded-lg p-1.5 text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                    </div>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{n.body}</p>
                </Panel>
              ))}
            </div>
          </div>
        )}

        {/* MODULES HUB (Full Mobile ERP Access) */}
        {tab === 'modules' && (
          <div className="space-y-5">
            <div>
              <h1 className="font-display text-xl font-semibold">Tous les modules</h1>
              <p className="text-xs text-[var(--text-secondary)]">
                Accès complet à l&apos;ERP REVÊTEMENT adapté au mobile.
              </p>
            </div>

            {(['operations', 'gestion', 'system'] as const).map((cat) => {
              const items = moduleEntries.filter((m) => m.category === cat && m.allowed);
              if (items.length === 0) return null;
              const catTitle =
                cat === 'operations'
                  ? 'Opérations & Terrain'
                  : cat === 'gestion'
                  ? 'Gestion & Ressources'
                  : 'Pilotage & Système';
              return (
                <div key={cat} className="space-y-2.5">
                  <h2 className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider px-1">
                    {catTitle}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {items.map(({ key, label, subtitle, Icon }) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setSelectedRecordId(null);
                          setTab(key);
                        }}
                        className="flex min-h-[60px] items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3 text-left transition-colors hover:border-[var(--accent)] cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
                            <Icon className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{label}</p>
                            <p className="truncate text-xs text-[var(--text-secondary)]">{subtitle}</p>
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* FULL ERP MODULES ON MOBILE */}
        {tab === 'projects' && <ProjectsModule role={user.role} lang={lang} initialSelectedId={selectedRecordId} />}
        {tab === 'contracts' && <ContractsModule role={user.role} />}
        {tab === 'crm' && <CrmModule role={user.role} />}
        {tab === 'finance' && <FinanceModule role={user.role} lang={lang} />}
        {tab === 'stock' && <StockModule role={user.role} />}
        {tab === 'hr' && <HrModule role={user.role} />}
        {tab === 'assets' && <AssetsModule role={user.role} />}
        {tab === 'documents' && <DocumentsModule role={user.role} />}
        {tab === 'reports' && <ReportsModule />}
        {tab === 'admin' && <AdminModule role={user.role} lang={lang} />}

        {/* PROFILE & SYNC CONTROLS */}
        {tab === 'profile' && (
          <div className="space-y-4">
            <Panel className="p-5 space-y-2">
              <p className="font-display text-lg font-semibold">{user.fullName}</p>
              <p className="text-xs text-[var(--text-secondary)]">{user.email} · {ROLE_LABELS[lang][user.role]}</p>
              <p className="text-xs text-[var(--text-secondary)]">{user.title}</p>
            </Panel>

            <Panel className="p-4 space-y-3">
              <p className="text-sm font-medium">Mode hors ligne &amp; file d’attente</p>
              <p className="text-xs text-[var(--text-secondary)]">
                Basculez en mode hors ligne pour tester la mise en file d’attente locale des tâches, notes et événements, puis resynchronisez.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button variant={isOffline ? 'primary' : 'secondary'} className="min-h-[44px]" onClick={onToggleOffline}>
                  {isOffline ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
                  <span>{isOffline ? 'Repasser en ligne' : 'Simuler hors ligne'}</span>
                </Button>
                <Button variant="secondary" className="min-h-[44px]" disabled={isOffline} onClick={onFlushOutbox}>
                  <RefreshCw className="h-4 w-4" />
                  <span>Synchroniser</span>
                </Button>
              </div>
            </Panel>

            <Panel className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Installer l&apos;application</p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Accès plein écran depuis l&apos;écran d&apos;accueil Android ou iOS.
                  </p>
                </div>
                <PWAInstallButton label="Installer" />
              </div>
            </Panel>

            <div className="grid gap-2">
              <Button variant="secondary" className="w-full min-h-[44px]" onClick={onSwitchToDesktop}>
                <Monitor className="h-4 w-4" />
                <span>Ouvrir l’ERP Bureau</span>
              </Button>
              <Button variant="danger" className="w-full min-h-[44px]" onClick={onLogout}>
                <LogOut className="h-4 w-4" />
                <span>Déconnexion</span>
              </Button>
            </div>
          </div>
        )}
      </main>

      {/* Fixed 5-item Bottom Navigation Bar */}
      <nav
        aria-label="Navigation mobile ERP"
        className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 border-t border-[var(--border-subtle)] bg-[var(--bg-nav)]/95 backdrop-blur-md no-print"
      >
        {[
          { k: 'home', label: 'Accueil', Icon: Home },
          { k: 'notifications', label: unreadCount > 0 ? `Alertes (${unreadCount})` : 'Alertes', Icon: Bell },
          { k: 'tasks', label: 'Tâches', Icon: CheckSquare },
          { k: 'calendar', label: 'Agenda', Icon: CalendarDays },
          { k: 'modules', label: 'Modules', Icon: LayoutGrid },
        ].map(({ k, label, Icon }) => {
          const active =
            tab === k ||
            (k === 'home' && (tab === 'approvals' || tab === 'notes')) ||
            (k === 'modules' && (isErpTab || tab === 'profile'));
          return (
            <button
              key={k}
              type="button"
              onClick={() => {
                setSelectedRecordId(null);
                if (k !== 'notifications') setNotifRulesView(false);
                setTab(k as MobileTab);
              }}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-1 text-[10px] font-medium cursor-pointer ${
                active ? 'text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={deleteTarget?.kind === 'note' ? 'Supprimer la note' : 'Supprimer l’événement'}
        itemLabel={deleteTarget?.label || ''}
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
