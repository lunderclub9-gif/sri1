import React, { useState } from 'react';
import {
  RefreshCw,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Camera,
  Trash2,
  GitMerge,
  ArrowRightLeft,
} from 'lucide-react';
import { getSyncStateLabelFr, planSafeMerge } from '../domain/sync';
import type { OutboxOperation, PendingPhotoItem, SyncConflictRecord } from '../types/domain';
import { Button, Modal, StatusText } from './ui/Primitives';

interface SyncCenterModalProps {
  open: boolean;
  isOffline: boolean;
  syncing: boolean;
  lastSyncAt: string | null;
  outbox: OutboxOperation[];
  pendingPhotos: PendingPhotoItem[];
  conflicts: SyncConflictRecord[];
  onClose: () => void;
  onSyncNow: () => void;
  onDismissOutboxOp: (idempotencyKey: string) => void;
  onDismissPhoto: (clientDocumentId: string) => void;
  onResolveConflict: (
    conflictId: string,
    resolution: 'KEEP_LOCAL' | 'KEEP_SERVER' | 'MERGE_SAFE',
    mergedPayload?: Record<string, unknown>
  ) => Promise<void>;
}

const FIELD_LABELS_FR: Record<string, string> = {
  fullName: 'Nom complet',
  roleTitle: 'Poste',
  department: 'Département',
  contractType: 'Type de contrat',
  contractEndDate: 'Fin de contrat',
  phone: 'Téléphone',
  email: 'E-mail',
  skills: 'Compétences',
  assignedProject: 'Chantier affecté',
  status: 'Statut',
  blockerReason: 'Motif de blocage',
};

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Jamais synchronisé';
  return iso.slice(0, 19).replace('T', ' ');
}

export function SyncCenterModal({
  open,
  isOffline,
  syncing,
  lastSyncAt,
  outbox,
  pendingPhotos,
  conflicts,
  onClose,
  onSyncNow,
  onDismissOutboxOp,
  onDismissPhoto,
  onResolveConflict,
}: SyncCenterModalProps) {
  const [confirmOpKey, setConfirmOpKey] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [compareConflict, setCompareConflict] = useState<SyncConflictRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const pendingCount = outbox.filter((o) => o.state === 'PENDING' || o.state === 'SYNCING').length;
  const failedCount = outbox.filter((o) => o.state === 'FAILED').length;
  const conflictCount = conflicts.length + outbox.filter((o) => o.state === 'CONFLICT').length;

  const handleResolve = async (
    c: SyncConflictRecord,
    mode: 'KEEP_LOCAL' | 'KEEP_SERVER' | 'MERGE_SAFE'
  ) => {
    setResolvingId(c.id);
    setErrorMsg('');
    try {
      const merged =
        mode === 'MERGE_SAFE'
          ? planSafeMerge(c.baseSnapshot, c.localSnapshot, c.serverSnapshot).merged
          : undefined;
      await onResolveConflict(c.id, mode, merged);
      if (compareConflict?.id === c.id) setCompareConflict(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de résoudre ce conflit.');
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <Modal open={open} title="Centre de synchronisation & hors ligne" onClose={onClose} wide>
      <div className="space-y-5">
        {/* Global Status Summary */}
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <p className="text-[11px] text-[var(--text-muted)]">Connexion</p>
            <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold">
              {isOffline ? (
                <>
                  <WifiOff className="h-3.5 w-3.5 text-[var(--warning)]" />
                  <span className="text-[var(--warning)]">Disponible hors ligne</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                  <span className="text-[var(--success)]">Connecté</span>
                </>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <p className="text-[11px] text-[var(--text-muted)]">En attente</p>
            <p className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
              {pendingCount + pendingPhotos.length}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <p className="text-[11px] text-[var(--text-muted)]">Conflits</p>
            <p className={`mt-1 font-mono-tabular text-sm font-semibold ${conflictCount > 0 ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]'}`}>
              {conflictCount}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <p className="text-[11px] text-[var(--text-muted)]">Échecs</p>
            <p className={`mt-1 font-mono-tabular text-sm font-semibold ${failedCount > 0 ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]'}`}>
              {failedCount}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-[var(--text-secondary)]">
            <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span>Dernière synchronisation réussie : <strong className="font-mono-tabular text-[var(--text-primary)]">{formatDateTime(lastSyncAt)}</strong></span>
          </div>
          <Button size="sm" variant="primary" disabled={isOffline || syncing} onClick={onSyncNow}>
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Synchronisation…' : 'Synchroniser maintenant'}</span>
          </Button>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
            {errorMsg}
          </div>
        )}

        {/* Open Conflicts Section */}
        {conflicts.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--danger)]">
              <AlertTriangle className="h-4 w-4" />
              <span>Conflits de modification multi-appareils ({conflicts.length})</span>
            </div>
            {conflicts.map((c) => {
              const mergePlan = planSafeMerge(c.baseSnapshot, c.localSnapshot, c.serverSnapshot);
              return (
                <div
                  key={c.id}
                  className="rounded-2xl border border-[var(--danger)]/40 bg-[var(--danger-soft)]/30 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[var(--text-primary)]">{c.recordLabel}</p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Champs en conflit : {c.conflictingFields.map((f) => FIELD_LABELS_FR[f] || f).join(', ') || 'Données concurrentes'}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setCompareConflict(compareConflict?.id === c.id ? null : c)}
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      <span>{compareConflict?.id === c.id ? 'Masquer comparaison' : 'Comparer les modifications'}</span>
                    </Button>
                  </div>

                  {compareConflict?.id === c.id && (
                    <div className="grid gap-3 sm:grid-cols-2 text-xs">
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3 space-y-1.5">
                        <p className="font-semibold text-[var(--accent-text)]">Version locale (cet appareil)</p>
                        {Object.entries(c.localSnapshot)
                          .filter(([k]) => !['id', 'version', 'updatedAt', 'clientRecordId', 'expectedVersion'].includes(k))
                          .map(([k, v]) => (
                            <div key={k} className="flex justify-between gap-2">
                              <span className="text-[var(--text-muted)]">{FIELD_LABELS_FR[k] || k}</span>
                              <span className={`font-medium text-right ${c.conflictingFields.includes(k) ? 'text-[var(--warning)]' : 'text-[var(--text-primary)]'}`}>
                                {String(v ?? '—')}
                              </span>
                            </div>
                          ))}
                      </div>
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3 space-y-1.5">
                        <p className="font-semibold text-[var(--success)]">Version serveur</p>
                        {Object.entries(c.serverSnapshot)
                          .filter(([k]) => !['id', 'version', 'updatedAt', 'clientRecordId', 'syncState'].includes(k))
                          .map(([k, v]) => (
                            <div key={k} className="flex justify-between gap-2">
                              <span className="text-[var(--text-muted)]">{FIELD_LABELS_FR[k] || k}</span>
                              <span className={`font-medium text-right ${c.conflictingFields.includes(k) ? 'text-[var(--warning)]' : 'text-[var(--text-primary)]'}`}>
                                {String(v ?? '—')}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={resolvingId === c.id}
                      onClick={() => void handleResolve(c, 'KEEP_LOCAL')}
                    >
                      Conserver la version locale
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={resolvingId === c.id}
                      onClick={() => void handleResolve(c, 'KEEP_SERVER')}
                    >
                      Conserver la version serveur
                    </Button>
                    {mergePlan.canAutoMerge && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={resolvingId === c.id}
                        onClick={() => void handleResolve(c, 'MERGE_SAFE')}
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        <span>Fusionner (sans conflit)</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pending Outbox Operations */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[var(--text-primary)]">
            File d’opérations hors ligne ({outbox.length})
          </p>
          {outbox.length === 0 ? (
            <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3 text-xs text-[var(--text-secondary)]">
              Aucune opération locale en attente. Toutes vos saisies prises en charge sont synchronisées.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5">
              {outbox.map((op) => (
                <div key={op.idempotencyKey} className="flex items-start justify-between gap-3 py-3 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">{op.label}</span>
                      <StatusText
                        label={getSyncStateLabelFr(op.state)}
                        tone={op.state === 'CONFLICT' || op.state === 'FAILED' ? 'danger' : 'warning'}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                      {op.createdAt.slice(0, 16).replace('T', ' ')} · {op.attempts} tentative(s)
                    </p>
                    {op.errorMessage && (
                      <p className="text-[11px] text-[var(--danger)]">{op.errorMessage}</p>
                    )}
                  </div>
                  {confirmOpKey === op.idempotencyKey ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-[var(--danger)]"
                        onClick={() => {
                          onDismissOutboxOp(op.idempotencyKey);
                          setConfirmOpKey(null);
                        }}
                      >
                        Confirmer
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmOpKey(null)}>
                        Annuler
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Retirer de la file"
                      onClick={() => setConfirmOpKey(op.idempotencyKey)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Pending Photos */}
        {pendingPhotos.length > 0 && (
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Camera className="h-3.5 w-3.5 text-[var(--accent-text)]" />
              <span>Photos en attente d’envoi ({pendingPhotos.length})</span>
            </p>
            <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5">
              {pendingPhotos.map((p) => (
                <div key={p.clientDocumentId} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--text-primary)] truncate">{p.title}</p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {p.fileName} · {Math.round(p.sizeBytes / 1024)} Ko · {p.linkedLabel || 'Archive'}
                    </p>
                    {p.errorMessage && (
                      <p className="text-[11px] text-[var(--danger)]">{p.errorMessage}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusText
                      label={getSyncStateLabelFr(p.state)}
                      tone={p.state === 'FAILED' ? 'danger' : 'warning'}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onDismissPhoto(p.clientDocumentId)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
          Politique de sécurité : les opérations financières, validations, paies et mouvements de stock exigent toujours une confirmation en ligne du serveur central et ne sont jamais validés silencieusement hors ligne.
        </p>
      </div>
    </Modal>
  );
}
