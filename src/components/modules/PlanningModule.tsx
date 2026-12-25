import React, { useEffect, useState } from 'react';
import { Plus, CalendarDays, LayoutGrid, List, Trash2 } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { TASK_STATUS_LABELS } from '../../i18n/strings';
import { hasPermission } from '../../domain/rbac';
import type { CalendarEvent, LanguageCode, Project, RoleKey, TaskItem, TaskStatus } from '../../types/domain';
import {
  Button,
  ConfirmDeleteModal,
  Field,
  LoadingRows,
  Modal,
  Panel,
  SectionHeader,
  StatusText,
  inputCls,
} from '../ui/Primitives';

interface DirUser {
  id: string;
  fullName: string;
  role: string;
}

export function PlanningModule({
  role,
  lang,
  openCreateTrigger,
  onClearTrigger,
}: {
  role: RoleKey;
  lang: LanguageCode;
  openCreateTrigger?: 'task' | 'event' | null;
  onClearTrigger?: () => void;
}) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [users, setUsers] = useState<DirUser[]>([]);
  const [view, setView] = useState<'list' | 'kanban' | 'calendar'>('kanban');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [taskModal, setTaskModal] = useState(false);
  const [tTitle, setTTitle] = useState('');
  const [tDesc, setTDesc] = useState('');
  const [tProject, setTProject] = useState('');
  const [tAssignee, setTAssignee] = useState('');
  const [tPriority, setTPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');
  const [tDue, setTDue] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });

  const [eventModal, setEventModal] = useState(false);
  const [eTitle, setETitle] = useState('');
  const [eStart, setEStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.toISOString().slice(0, 10)}T10:00`;
  });
  const [eLoc, setELoc] = useState('');
  const [eProject, setEProject] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'task' | 'event'; id: string; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [ts, evs, prjs, dir] = await Promise.all([
        apiRequest<TaskItem[]>('/api/tasks'),
        apiRequest<CalendarEvent[]>('/api/calendar'),
        apiRequest<Project[]>('/api/projects'),
        apiRequest<DirUser[]>('/api/directory'),
      ]);
      setTasks(ts);
      setEvents(evs);
      setProjects(prjs);
      setUsers(dir);
      if (dir[0] && !tAssignee) setTAssignee(dir[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement planning.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (openCreateTrigger === 'task' && hasPermission(role, 'planning', 'create')) {
      setTaskModal(true);
      onClearTrigger?.();
    } else if (openCreateTrigger === 'event' && hasPermission(role, 'calendar', 'create')) {
      setEventModal(true);
      onClearTrigger?.();
    }
  }, [openCreateTrigger]);

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: tTitle,
          description: tDesc,
          projectId: tProject || null,
          assigneeId: tAssignee,
          priority: tPriority,
          dueDate: tDue,
        }),
      });
      setTaskModal(false);
      setTTitle('');
      setTDesc('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création tâche.');
    }
  }

  async function handleCreateEvent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/calendar', {
        method: 'POST',
        body: JSON.stringify({
          title: eTitle,
          startAt: eStart,
          location: eLoc,
          projectId: eProject || null,
        }),
      });
      setEventModal(false);
      setETitle('');
      setELoc('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création événement.');
    }
  }

  async function handleMoveTask(taskId: string, status: TaskStatus) {
    setError(null);
    try {
      await apiRequest(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transition refusée.');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const path = deleteTarget.kind === 'task' ? `/api/tasks/${deleteTarget.id}` : `/api/calendar/${deleteTarget.id}`;
      await apiRequest(path, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingRows count={5} />;

  const columns: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE'];

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Planning & Tâches"
        subtitle="Kanban, liste de tâches et agenda chantier synchronisés avec le compagnon mobile."
        action={
          <div className="flex items-center gap-2">
            {hasPermission(role, 'calendar', 'create') && (
              <Button variant="secondary" size="sm" onClick={() => setEventModal(true)}>
                <CalendarDays className="h-3.5 w-3.5" />
                <span>Événement</span>
              </Button>
            )}
            {hasPermission(role, 'planning', 'create') && (
              <Button variant="primary" size="sm" onClick={() => setTaskModal(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>Nouvelle tâche</span>
              </Button>
            )}
          </div>
        }
      />

      {error && (
        <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}

      <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-nav)] p-1 w-fit">
        <button
          type="button"
          onClick={() => setView('kanban')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
            view === 'kanban' ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
          }`}
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          <span>Kanban</span>
        </button>
        <button
          type="button"
          onClick={() => setView('list')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
            view === 'list' ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
          }`}
        >
          <List className="h-3.5 w-3.5" />
          <span>Liste</span>
        </button>
        <button
          type="button"
          onClick={() => setView('calendar')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
            view === 'calendar' ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
          }`}
        >
          <CalendarDays className="h-3.5 w-3.5" />
          <span>Agenda</span>
        </button>
      </div>

      {view === 'kanban' && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {columns.map((col) => {
            const items = tasks.filter((t) => t.status === col);
            return (
              <Panel key={col} className="p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {TASK_STATUS_LABELS[lang][col]}
                  </span>
                  <span className="font-mono-tabular text-xs text-[var(--text-secondary)]">{items.length}</span>
                </div>
                <div className="space-y-3">
                  {items.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium text-[var(--text-primary)]">{t.title}</p>
                        {hasPermission(role, 'planning', 'delete') && (
                          <button
                            type="button"
                            aria-label={`Supprimer ${t.title}`}
                            onClick={() => {
                              setDeleteError('');
                              setDeleteTarget({ kind: 'task', id: t.id, label: t.title });
                            }}
                            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {t.projectName || 'Général'} · {t.assigneeName}
                      </p>
                      {t.blockerReason && (
                        <p className="text-xs text-[var(--danger)]">{t.blockerReason}</p>
                      )}
                      <div className="flex items-center justify-between pt-1">
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                          {t.dueDate}
                        </span>
                        <select
                          aria-label={`Statut de ${t.title}`}
                          value={t.status}
                          onChange={(e) => handleMoveTask(t.id, e.target.value as TaskStatus)}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-[var(--text-primary)] cursor-pointer"
                        >
                          {columns.map((s) => (
                            <option key={s} value={s}>{TASK_STATUS_LABELS[lang][s]}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                  {items.length === 0 && (
                    <p className="py-4 text-center text-xs text-[var(--text-muted)]">Aucune tâche</p>
                  )}
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      {view === 'list' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Tâche</th>
                <th className="px-4 py-3 font-medium">Chantier</th>
                <th className="px-4 py-3 font-medium">Assigné</th>
                <th className="px-4 py-3 font-medium">Statut</th>
                <th className="px-5 py-3 font-medium text-right">Échéance</th>
                {hasPermission(role, 'planning', 'delete') && (
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {tasks.map((t) => (
                <tr key={t.id}>
                  <td className="px-5 py-3 font-medium">{t.title}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{t.projectName || '—'}</td>
                  <td className="px-4 py-3 text-xs">{t.assigneeName}</td>
                  <td className="px-4 py-3">
                    <StatusText
                      label={TASK_STATUS_LABELS[lang][t.status]}
                      tone={t.status === 'DONE' ? 'success' : t.status === 'BLOCKED' ? 'danger' : t.status === 'IN_PROGRESS' ? 'accent' : 'neutral'}
                    />
                  </td>
                  <td className="px-5 py-3 text-right font-mono-tabular text-xs">{t.dueDate}</td>
                  {hasPermission(role, 'planning', 'delete') && (
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                        aria-label={`Supprimer ${t.title}`}
                        onClick={() => {
                          setDeleteError('');
                          setDeleteTarget({ kind: 'task', id: t.id, label: t.title });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Supprimer</span>
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {view === 'calendar' && (
        <Panel className="divide-y divide-[var(--border-subtle)]">
          {events.map((ev) => (
            <div key={ev.id} className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
              <div className="space-y-1">
                <p className="font-medium text-sm text-[var(--text-primary)]">{ev.title}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {ev.location || 'Lieu non précisé'} · {ev.projectName || 'Équipe générale'} · {ev.participants}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono-tabular text-xs text-[var(--accent-text)]">
                  {ev.startAt.replace('T', ' ').slice(0, 16)}
                </span>
                {hasPermission(role, 'calendar', 'delete') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                    aria-label={`Supprimer ${ev.title}`}
                    onClick={() => {
                      setDeleteError('');
                      setDeleteTarget({ kind: 'event', id: ev.id, label: ev.title });
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Supprimer</span>
                  </Button>
                )}
              </div>
            </div>
          ))}
        </Panel>
      )}

      <Modal open={taskModal} title="Nouvelle tâche" onClose={() => setTaskModal(false)}>
        <form onSubmit={handleCreateTask} className="space-y-4">
          <Field label="Titre de la tâche">
            <input required value={tTitle} onChange={(e) => setTTitle(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Description">
            <textarea rows={2} value={tDesc} onChange={(e) => setTDesc(e.target.value)} className={inputCls} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Chantier lié">
              <select value={tProject} onChange={(e) => setTProject(e.target.value)} className={inputCls}>
                <option value="">Général</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.reference} — {p.name}</option>)}
              </select>
            </Field>
            <Field label="Assignée à">
              <select required value={tAssignee} onChange={(e) => setTAssignee(e.target.value)} className={inputCls}>
                {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
              </select>
            </Field>
            <Field label="Priorité">
              <select value={tPriority} onChange={(e) => setTPriority(e.target.value as typeof tPriority)} className={inputCls}>
                <option value="LOW">Basse</option>
                <option value="MEDIUM">Normale</option>
                <option value="HIGH">Haute</option>
                <option value="URGENT">Urgente</option>
              </select>
            </Field>
            <Field label="Échéance">
              <input type="date" required value={tDue} onChange={(e) => setTDue(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setTaskModal(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Créer &amp; notifier</Button>
          </div>
        </form>
      </Modal>

      <Modal open={eventModal} title="Nouvel événement agenda" onClose={() => setEventModal(false)}>
        <form onSubmit={handleCreateEvent} className="space-y-4">
          <Field label="Titre">
            <input required value={eTitle} onChange={(e) => setETitle(e.target.value)} className={inputCls} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date et heure">
              <input type="datetime-local" required value={eStart} onChange={(e) => setEStart(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Lieu">
              <input value={eLoc} onChange={(e) => setELoc(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Chantier lié">
            <select value={eProject} onChange={(e) => setEProject(e.target.value)} className={inputCls}>
              <option value="">Aucun</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.reference} — {p.name}</option>)}
            </select>
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setEventModal(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Planifier</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={deleteTarget?.kind === 'task' ? 'Supprimer la tâche' : 'Supprimer l’événement'}
        itemLabel={deleteTarget?.label || ''}
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
