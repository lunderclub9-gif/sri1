import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, Paperclip, CheckCircle2, XCircle, CalendarClock, Search, Users, UserCheck } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { hasPermission } from '../../domain/rbac';
import { generateIdempotencyKey } from '../../domain/sync';
import { appendOutboxOperation, getOrCreateDeviceId, loadOfflineSnapshot } from '../../services/offlineStore';
import type { Employee, LeaveRequest, RoleKey } from '../../types/domain';
import { Button, ConfirmDeleteModal, Field, LoadingRows, Modal, Panel, SectionHeader, StatusText, inputCls } from '../ui/Primitives';
import { EntityDocumentsDrawer } from '../EntityDocumentsDrawer';
import { PayrollTab } from './PayrollTab';

export function HrModule({ role }: { role: RoleKey }) {
  const [activeTab, setActiveTab] = useState<'STAFF' | 'PAYROLL'>('STAFF');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employeeStatusFilter, setEmployeeStatusFilter] = useState<'ALL' | Employee['status']>('ALL');
  const [employeeDepartmentFilter, setEmployeeDepartmentFilter] = useState('ALL');

  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [fullName, setFullName] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [department, setDepartment] = useState('Opérations');
  const [assignedProject, setAssignedProject] = useState('');
  const [contractType, setContractType] = useState<'CDI' | 'CDD' | 'MISSION'>('CDI');
  const [contractEndDate, setContractEndDate] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [skills, setSkills] = useState('');
  const [baseSalaryDzd, setBaseSalaryDzd] = useState('');
  const [hourlyRateDzd, setHourlyRateDzd] = useState('');
  const [status, setStatus] = useState<Employee['status']>('ACTIVE');

  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveEmployeeId, setLeaveEmployeeId] = useState('');
  const [leaveType, setLeaveType] = useState('Congé annuel');
  const [leaveStart, setLeaveStart] = useState(new Date().toISOString().slice(0, 10));
  const [leaveEnd, setLeaveEnd] = useState(new Date().toISOString().slice(0, 10));
  const [leaveReason, setLeaveReason] = useState('');

  const [docsTarget, setDocsTarget] = useState<Employee | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [syncNotice, setSyncNotice] = useState('');

  const canCreate = hasPermission(role, 'hr', 'create');
  const canEdit = hasPermission(role, 'hr', 'edit');
  const canDelete = hasPermission(role, 'hr', 'delete');

  async function load() {
    setLoading(true);
    try {
      const res = await apiRequest<{ employees: Employee[]; leaves: LeaveRequest[] }>('/api/hr');
      setEmployees(res.employees);
      setLeaves(res.leaves);
      if (!leaveEmployeeId && res.employees.length > 0) {
        setLeaveEmployeeId(res.employees[0].id);
      }
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        const snap = await loadOfflineSnapshot();
        if (snap.employees.length > 0) {
          setEmployees(snap.employees as unknown as Employee[]);
          setSyncNotice('Hors ligne : affichage de la copie locale des collaborateurs. Les ajouts et modifications seront synchronisés automatiquement.');
        }
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function openCreate() {
    setEditingEmp(null);
    setFullName('');
    setRoleTitle('');
    setDepartment('Opérations');
    setAssignedProject('');
    setContractType('CDI');
    setContractEndDate('');
    setPhone('');
    setEmail('');
    setSkills('');
    setBaseSalaryDzd('');
    setHourlyRateDzd('');
    setStatus('ACTIVE');
    setEmpModalOpen(true);
  }

  function openEdit(emp: Employee) {
    setEditingEmp(emp);
    setFullName(emp.fullName);
    setRoleTitle(emp.roleTitle);
    setDepartment(emp.department);
    setAssignedProject(emp.assignedProject || '');
    setContractType(emp.contractType);
    setContractEndDate(emp.contractEndDate || '');
    setPhone(emp.phone);
    setEmail(emp.email);
    setSkills(emp.skills);
    setBaseSalaryDzd(emp.baseSalaryMinor ? (emp.baseSalaryMinor / 100).toString() : '');
    setHourlyRateDzd(emp.hourlyRateMinor ? (emp.hourlyRateMinor / 100).toString() : '');
    setStatus(emp.status);
    setEmpModalOpen(true);
  }

  async function handleSaveEmployee(e: React.FormEvent) {
    e.preventDefault();
    setSyncNotice('');
    const payload = {
      fullName: fullName.trim(),
      roleTitle: roleTitle.trim(),
      department: department.trim(),
      assignedProject: assignedProject.trim() || null,
      contractType,
      contractEndDate: contractEndDate || null,
      phone: phone.trim(),
      email: email.trim(),
      skills: skills.trim(),
      baseSalaryMinor: Math.max(0, Math.round((Number(baseSalaryDzd.replace(',', '.')) || 0) * 100)),
      hourlyRateMinor: Math.max(0, Math.round((Number(hourlyRateDzd.replace(',', '.')) || 0) * 100)),
      status,
    };
    try {
      if (editingEmp) {
        await apiRequest(`/api/hr/employees/${editingEmp.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...payload,
            expectedVersion: editingEmp.version,
          }),
        });
      } else {
        const clientRecordId = generateIdempotencyKey('emp');
        await apiRequest('/api/hr/employees', {
          method: 'POST',
          body: JSON.stringify({ ...payload, clientRecordId }),
        });
      }
      setEmpModalOpen(false);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setSyncNotice('Conflit détecté : cette fiche collaborateur a été modifiée sur un autre appareil. Rechargez la liste avant de réessayer.');
        setEmpModalOpen(false);
        await load();
        return;
      }
      if (err instanceof ApiError && err.isNetworkError) {
        const deviceId = getOrCreateDeviceId();
        const nowIso = new Date().toISOString();
        if (editingEmp) {
          const baseSnapshot: Record<string, unknown> = {
            fullName: editingEmp.fullName,
            roleTitle: editingEmp.roleTitle,
            department: editingEmp.department,
            assignedProject: editingEmp.assignedProject,
            contractType: editingEmp.contractType,
            contractEndDate: editingEmp.contractEndDate,
            phone: editingEmp.phone,
            email: editingEmp.email,
            skills: editingEmp.skills,
            status: editingEmp.status,
          };
          appendOutboxOperation({
            idempotencyKey: generateIdempotencyKey('empupd'),
            deviceId,
            entityType: 'EMPLOYEE_UPDATE',
            endpoint: `/api/hr/employees/${editingEmp.id}`,
            method: 'PATCH',
            payload: { ...payload, expectedVersion: editingEmp.version },
            baseSnapshot,
            expectedVersion: editingEmp.version,
            label: `Mise à jour collaborateur : ${payload.fullName}`,
            createdAt: nowIso,
            attempts: 0,
            errorMessage: null,
            state: 'PENDING',
          });
          setEmployees((prev) =>
            prev.map((row) =>
              row.id === editingEmp.id ? { ...row, ...payload, syncState: 'PENDING' } : row
            )
          );
          setSyncNotice('Hors ligne : modification enregistrée dans la file d’attente — synchronisation automatique dès le retour de la connexion.');
        } else {
          const clientRecordId = generateIdempotencyKey('emp');
          appendOutboxOperation({
            idempotencyKey: generateIdempotencyKey('empnew'),
            deviceId,
            clientRecordId,
            entityType: 'EMPLOYEE_CREATE',
            endpoint: '/api/hr/employees',
            method: 'POST',
            payload: { ...payload, clientRecordId },
            label: `Nouveau collaborateur : ${payload.fullName}`,
            createdAt: nowIso,
            attempts: 0,
            errorMessage: null,
            state: 'PENDING',
          });
          setEmployees((prev) => [
            {
              id: `local-${clientRecordId}`,
              employeeCode: 'EN ATTENTE',
              fullName: payload.fullName,
              roleTitle: payload.roleTitle,
              department: payload.department,
              assignedProject: payload.assignedProject,
              contractType: payload.contractType,
              contractEndDate: payload.contractEndDate,
              phone: payload.phone,
              email: payload.email,
              skills: payload.skills,
              status: payload.status,
              hireDate: nowIso.slice(0, 10),
              attendanceRate: 100,
              syncState: 'PENDING',
              clientRecordId,
            },
            ...prev,
          ]);
          setSyncNotice('Hors ligne : collaborateur ajouté localement — création serveur automatique dès le retour de la connexion.');
        }
        window.dispatchEvent(new CustomEvent('rvt:outbox-updated'));
        setEmpModalOpen(false);
        return;
      }
      setSyncNotice(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.');
    }
  }

  async function handleCreateLeave(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest('/api/hr/leaves', {
      method: 'POST',
      body: JSON.stringify({
        employeeId: leaveEmployeeId,
        leaveType,
        startDate: leaveStart,
        endDate: leaveEnd,
        reason: leaveReason.trim(),
      }),
    });
    setLeaveOpen(false);
    setLeaveReason('');
    await load();
  }

  async function handleLeaveDecision(id: string, nextStatus: 'APPROVED' | 'REJECTED') {
    await apiRequest(`/api/hr/leaves/${id}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
    await load();
  }

  async function handleDeleteLeave(id: string) {
    await apiRequest(`/api/hr/leaves/${id}`, { method: 'DELETE' });
    await load();
  }

  async function handleDeleteEmployee() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await apiRequest(`/api/hr/employees/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingRows count={4} />;

  const todayIso = new Date().toISOString().slice(0, 10);
  const contractAlertDate = new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10);
  const departments = Array.from(new Set(employees.map((employee) => employee.department).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr'));
  const normalizedSearch = employeeSearch.trim().toLocaleLowerCase('fr');
  const filteredEmployees = employees.filter((employee) => {
    const matchesSearch = !normalizedSearch || [employee.fullName, employee.employeeCode, employee.phone, employee.roleTitle, employee.skills, employee.assignedProject || '']
      .some((value) => value.toLocaleLowerCase('fr').includes(normalizedSearch));
    const matchesStatus = employeeStatusFilter === 'ALL' || employee.status === employeeStatusFilter;
    const matchesDepartment = employeeDepartmentFilter === 'ALL' || employee.department === employeeDepartmentFilter;
    return matchesSearch && matchesStatus && matchesDepartment;
  });
  const activeCount = employees.filter((employee) => employee.status === 'ACTIVE').length;
  const leaveCount = employees.filter((employee) => employee.status === 'ON_LEAVE').length;
  const contractAlertCount = employees.filter((employee) => employee.contractEndDate && employee.contractEndDate >= todayIso && employee.contractEndDate <= contractAlertDate).length;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Ressources humaines"
        subtitle="Fiches collaborateurs, échéances CDD/Mission, congés avec validation, présence et dossiers RH restreints."
        action={
          <div className="flex flex-wrap gap-2">
            {canCreate && (
              <Button variant="secondary" size="sm" onClick={() => setLeaveOpen(true)}>
                <CalendarClock className="h-3.5 w-3.5" />
                <span>Demander un congé</span>
              </Button>
            )}
            {canCreate && (
              <Button variant="primary" size="sm" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" />
                <span>Nouveau collaborateur</span>
              </Button>
            )}
          </div>
        }
      />

      {syncNotice && (
        <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-4 py-2.5 text-xs text-[var(--text-primary)]">
          {syncNotice}
        </div>
      )}

      <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 p-1 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('STAFF')}
          className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors ${activeTab === 'STAFF' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
        >
          Collaborateurs &amp; Congés
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('PAYROLL')}
          className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors ${activeTab === 'PAYROLL' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
        >
          Présences &amp; Paie
        </button>
      </div>

      {activeTab === 'PAYROLL' ? (
        <PayrollTab employees={employees} role={role} />
      ) : (
        <>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Panel className="p-4"><div className="flex items-center justify-between"><span className="text-xs text-[var(--text-secondary)]">Effectif total</span><Users className="h-4 w-4 text-[var(--accent)]" /></div><p className="mt-2 font-display text-2xl font-semibold text-[var(--text-primary)]">{employees.length}</p><p className="text-xs text-[var(--text-muted)]">Collaborateurs enregistrés</p></Panel>
        <Panel className="p-4"><div className="flex items-center justify-between"><span className="text-xs text-[var(--text-secondary)]">En activité</span><UserCheck className="h-4 w-4 text-[var(--success)]" /></div><p className="mt-2 font-display text-2xl font-semibold text-[var(--text-primary)]">{activeCount}</p><p className="text-xs text-[var(--text-muted)]">Statut actif</p></Panel>
        <Panel className="p-4"><div className="flex items-center justify-between"><span className="text-xs text-[var(--text-secondary)]">En congé</span><CalendarClock className="h-4 w-4 text-[var(--warning)]" /></div><p className="mt-2 font-display text-2xl font-semibold text-[var(--text-primary)]">{leaveCount}</p><p className="text-xs text-[var(--text-muted)]">Collaborateurs absents</p></Panel>
        <Panel className="p-4"><div className="flex items-center justify-between"><span className="text-xs text-[var(--text-secondary)]">Contrats à surveiller</span><CalendarClock className="h-4 w-4 text-[var(--warning)]" /></div><p className="mt-2 font-display text-2xl font-semibold text-[var(--text-primary)]">{contractAlertCount}</p><p className="text-xs text-[var(--text-muted)]">Échéance dans les 45 jours</p></Panel>
      </div>

      <Panel className="p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(220px,1fr)_190px_190px]">
          <label className="relative block"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" /><input aria-label="Rechercher un collaborateur" value={employeeSearch} onChange={(event) => setEmployeeSearch(event.target.value)} placeholder="Nom, matricule, poste, téléphone, chantier…" className={"pl-9 " + inputCls} /></label>
          <select aria-label="Filtrer par statut" value={employeeStatusFilter} onChange={(event) => setEmployeeStatusFilter(event.target.value as typeof employeeStatusFilter)} className={inputCls}><option value="ALL">Tous les statuts</option><option value="ACTIVE">Actifs</option><option value="ON_LEAVE">En congé</option><option value="INACTIVE">Inactifs</option></select>
          <select aria-label="Filtrer par département" value={employeeDepartmentFilter} onChange={(event) => setEmployeeDepartmentFilter(event.target.value)} className={inputCls}><option value="ALL">Tous les départements</option>{departments.map((departmentName) => <option key={departmentName} value={departmentName}>{departmentName}</option>)}</select>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 text-xs text-[var(--text-muted)]"><span>{filteredEmployees.length} / {employees.length} collaborateur(s)</span><button type="button" className="font-medium text-[var(--accent)] hover:underline" onClick={() => { setEmployeeSearch(''); setEmployeeStatusFilter('ALL'); setEmployeeDepartmentFilter('ALL'); }}>Réinitialiser les filtres</button></div>
      </Panel>

      <Panel className="overflow-x-auto">
        <table className="w-full text-left text-sm min-w-[820px]">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
              <th className="px-5 py-3 font-medium">Collaborateur</th>
              <th className="px-4 py-3 font-medium">Poste &amp; Compétences</th>
              <th className="px-4 py-3 font-medium">Contrat &amp; Échéance</th>
              <th className="px-4 py-3 font-medium">Chantier</th>
              <th className="px-4 py-3 font-medium">Statut</th>
              <th className="px-4 py-3 font-medium text-right">Présence</th>
              <th className="px-5 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {filteredEmployees.map((e) => {
              const contractExpiring = Boolean(e.contractEndDate && e.contractEndDate <= new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10));
              return (
                <tr key={e.id}>
                  <td className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-[var(--text-primary)]">{e.fullName}</p>
                      {e.syncState === 'PENDING' && (
                        <StatusText label="En attente synchro" tone="warning" />
                      )}
                    </div>
                    <p className="text-xs font-mono-tabular text-[var(--text-secondary)]">{e.employeeCode} · {e.phone}</p>
                  </td>
                  <td className="px-4 py-3.5 text-xs">
                    <p className="text-[var(--text-primary)]">{e.roleTitle}</p>
                    <p className="text-[var(--text-secondary)]">{e.skills}</p>
                  </td>
                  <td className="px-4 py-3.5 text-xs">
                    <p className="text-[var(--text-primary)]">{e.contractType} · {e.department}</p>
                    {e.contractEndDate && (
                      <p className={`font-mono-tabular ${e.contractEndDate < todayIso ? 'text-[var(--danger)] font-semibold' : contractExpiring ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>
                        Fin : {e.contractEndDate}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3.5 font-mono-tabular text-xs">{e.assignedProject || '—'}</td>
                  <td className="px-4 py-3.5">
                    <StatusText
                      label={e.status === 'ACTIVE' ? 'Actif' : e.status === 'ON_LEAVE' ? 'En congé' : 'Inactif'}
                      tone={e.status === 'ACTIVE' ? 'success' : 'warning'}
                    />
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono-tabular text-xs">{e.attendanceRate}%</td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button size="sm" variant="ghost" title="Dossier RH" onClick={() => setDocsTarget(e)}>
                        <Paperclip className="h-3.5 w-3.5" />
                      </Button>
                      {canEdit && (
                        <Button size="sm" variant="ghost" title="Modifier" onClick={() => openEdit(e)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                          title="Supprimer"
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget(e);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filteredEmployees.length === 0 && (
              <tr><td colSpan={7} className="px-5 py-10 text-center text-sm text-[var(--text-secondary)]">Aucun collaborateur ne correspond à ces filtres.</td></tr>
            )}
          </tbody>
        </table>
      </Panel>

      <Panel className="p-6 space-y-3">
        <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">Absences &amp; congés</h3>
        <div className="divide-y divide-[var(--border-subtle)]">
          {leaves.length === 0 ? (
            <p className="py-4 text-sm text-[var(--text-secondary)]">Aucune demande enregistrée.</p>
          ) : (
            leaves.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm">
                <div>
                  <p className="font-medium text-[var(--text-primary)]">{l.employeeName} — {l.leaveType}</p>
                  <p className="text-xs font-mono-tabular text-[var(--text-secondary)]">
                    {l.startDate} → {l.endDate} {l.reason ? `· ${l.reason}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusText
                    label={l.status === 'APPROVED' ? 'Approuvé' : l.status === 'REJECTED' ? 'Refusé' : 'En attente'}
                    tone={l.status === 'APPROVED' ? 'success' : l.status === 'REJECTED' ? 'danger' : 'warning'}
                  />
                  {canEdit && l.status === 'PENDING' && (
                    <>
                      <Button size="sm" variant="ghost" title="Approuver" onClick={() => void handleLeaveDecision(l.id, 'APPROVED')} className="text-[var(--success)]">
                        <CheckCircle2 className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="ghost" title="Refuser" onClick={() => void handleLeaveDecision(l.id, 'REJECTED')} className="text-[var(--danger)]">
                        <XCircle className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                  {canDelete && (
                    <Button size="sm" variant="ghost" title="Supprimer" onClick={() => void handleDeleteLeave(l.id)} className="text-[var(--danger)]">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Panel>
        </>
      )}

      <Modal open={empModalOpen} title={editingEmp ? `Modifier ${editingEmp.employeeCode}` : 'Nouveau collaborateur'} onClose={() => setEmpModalOpen(false)}>
        <form onSubmit={handleSaveEmployee} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nom complet"><input required value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputCls} /></Field>
            <Field label="Intitulé du poste"><input required value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} className={inputCls} /></Field>
            <Field label="Département"><input required value={department} onChange={(e) => setDepartment(e.target.value)} className={inputCls} /></Field>
            <Field label="Chantier affecté"><input value={assignedProject} onChange={(e) => setAssignedProject(e.target.value)} placeholder="Nom ou référence du chantier" className={inputCls} /></Field>
            <Field label="Contrat">
              <select value={contractType} onChange={(e) => setContractType(e.target.value as typeof contractType)} className={inputCls}>
                <option value="CDI">CDI</option>
                <option value="CDD">CDD</option>
                <option value="MISSION">Mission</option>
              </select>
            </Field>
            <Field label="Date fin de contrat (CDD/Mission)">
              <input type="date" value={contractEndDate} onChange={(e) => setContractEndDate(e.target.value)} className={inputCls} />
            </Field>
            {editingEmp && (
              <Field label="Statut">
                <select value={status} onChange={(e) => setStatus(e.target.value as Employee['status'])} className={inputCls}>
                  <option value="ACTIVE">Actif</option>
                  <option value="ON_LEAVE">En congé</option>
                  <option value="INACTIVE">Inactif</option>
                </select>
              </Field>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Téléphone"><input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} /></Field>
            <Field label="E-mail"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Salaire de base mensuel (DA)"><input type="number" min="0" step="0.01" value={baseSalaryDzd} onChange={(e) => setBaseSalaryDzd(e.target.value)} placeholder="Ex. 65000" className={inputCls} /></Field>
            <Field label="Taux horaire H. sup. (DA)"><input type="number" min="0" step="0.01" value={hourlyRateDzd} onChange={(e) => setHourlyRateDzd(e.target.value)} placeholder="Ex. 450" className={inputCls} /></Field>
          </div>
          <Field label="Compétences techniques"><input value={skills} onChange={(e) => setSkills(e.target.value)} className={inputCls} placeholder="Ex. Époxy, Sablage Sa 2.5, DFT" /></Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setEmpModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">{editingEmp ? 'Mettre à jour' : 'Enregistrer'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={leaveOpen} title="Nouvelle demande d’absence / congé" onClose={() => setLeaveOpen(false)}>
        <form onSubmit={handleCreateLeave} className="space-y-4">
          <Field label="Collaborateur">
            <select required value={leaveEmployeeId} onChange={(e) => setLeaveEmployeeId(e.target.value)} className={inputCls}>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>
              ))}
            </select>
          </Field>
          <Field label="Type d’absence">
            <select value={leaveType} onChange={(e) => setLeaveType(e.target.value)} className={inputCls}>
              <option value="Congé annuel">Congé annuel</option>
              <option value="Arrêt maladie">Arrêt maladie</option>
              <option value="Absence autorisée">Absence autorisée</option>
              <option value="Sans solde">Congé sans solde</option>
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Début"><input type="date" required value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} className={inputCls} /></Field>
            <Field label="Fin"><input type="date" required value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} className={inputCls} /></Field>
          </div>
          <Field label="Motif (optionnel)"><input value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} className={inputCls} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setLeaveOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Soumettre</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={`Supprimer : ${deleteTarget?.employeeCode || ''}`}
        itemLabel={deleteTarget ? `${deleteTarget.fullName} (${deleteTarget.employeeCode})` : ''}
        warning="Les demandes de congés associées à cette fiche seront également supprimées."
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteEmployee}
      />

      {docsTarget && (
        <EntityDocumentsDrawer
          open={Boolean(docsTarget)}
          onClose={() => setDocsTarget(null)}
          linkedType="EMPLOYEE"
          linkedId={docsTarget.id}
          linkedLabel={`${docsTarget.employeeCode} · ${docsTarget.fullName}`}
          canEdit={canEdit}
          defaultCategory="HR_RESTRICTED"
        />
      )}
    </div>
  );
}
