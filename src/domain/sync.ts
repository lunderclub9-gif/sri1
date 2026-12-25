import type { OutboxOperation } from '../types/domain';

export type OfflinePolicy = 'QUEUE_ALLOWED' | 'SERVER_REQUIRED';

export type SyncEntityAction =
  | 'TASK_STATUS'
  | 'TASK_CREATE'
  | 'NOTE_CREATE'
  | 'CALENDAR_EVENT_CREATE'
  | 'TASK_COMMENT'
  | 'EMPLOYEE_CREATE'
  | 'EMPLOYEE_UPDATE'
  | 'PROJECT_CREATE'
  | 'DOCUMENT_UPLOAD'
  | 'APPROVAL_DECISION'
  | 'FINANCE_TRANSACTION'
  | 'STOCK_MOVEMENT'
  | 'PAYROLL_OPERATION';

/**
 * Explicit offline boundary policy matrix:
 * Operational drafts/profiles/tasks/notes/calendar/photos can be queued offline with
 * idempotency keys and version tracking. Approvals, financial transactions, payroll,
 * and stock movements require authoritative server confirmation.
 */
export function getOfflineBoundary(action: SyncEntityAction): OfflinePolicy {
  switch (action) {
    case 'TASK_STATUS':
    case 'TASK_CREATE':
    case 'NOTE_CREATE':
    case 'CALENDAR_EVENT_CREATE':
    case 'TASK_COMMENT':
    case 'EMPLOYEE_CREATE':
    case 'EMPLOYEE_UPDATE':
    case 'PROJECT_CREATE':
    case 'DOCUMENT_UPLOAD':
      return 'QUEUE_ALLOWED';
    case 'APPROVAL_DECISION':
    case 'FINANCE_TRANSACTION':
    case 'STOCK_MOVEMENT':
    case 'PAYROLL_OPERATION':
      return 'SERVER_REQUIRED';
  }
}

export function isActionAllowedOffline(action: SyncEntityAction): boolean {
  return getOfflineBoundary(action) === 'QUEUE_ALLOWED';
}

export function generateIdempotencyKey(prefix = 'op'): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

export function enqueueUniqueOperation(
  queue: OutboxOperation[],
  op: OutboxOperation
): OutboxOperation[] {
  if (queue.some((existing) => existing.idempotencyKey === op.idempotencyKey)) {
    return queue;
  }
  return [...queue, op];
}

/**
 * Capped exponential backoff for safe retry after transient outages.
 * 1st failure -> 2s, 2nd -> 4s, 3rd -> 8s, ... capped at 5 minutes.
 */
export function computeRetryDelayMs(attempts: number): number {
  const safeAttempts = Math.max(0, Math.min(10, Math.floor(attempts)));
  if (safeAttempts === 0) return 0;
  return Math.min(300_000, 2_000 * 2 ** (safeAttempts - 1));
}

export function isOperationDueForRetry(op: Pick<OutboxOperation, 'state' | 'nextRetryAt'>, nowMs = Date.now()): boolean {
  if (op.state === 'CONFLICT' || op.state === 'SYNCED' || op.state === 'SYNCING') return false;
  if (!op.nextRetryAt) return true;
  const dueMs = Date.parse(op.nextRetryAt);
  if (Number.isNaN(dueMs)) return true;
  return dueMs <= nowMs;
}

export type ConflictStrategy = 'SAFE_MERGE' | 'REJECT_AND_REFRESH' | 'STRICT_TRANSACTION';

export function getConflictStrategy(entityType: string): ConflictStrategy {
  const key = entityType.toLowerCase();
  if (key === 'finance' || key === 'stock' || key === 'approval' || key === 'payroll') {
    return 'STRICT_TRANSACTION';
  }
  if (key === 'task' || key === 'calendar_event' || key === 'employee' || key === 'project') {
    return 'SAFE_MERGE';
  }
  return 'REJECT_AND_REFRESH';
}

const IGNORED_MERGE_KEYS = new Set(['id', 'updatedAt', 'updated_at', 'version', 'syncState', 'clientRecordId', 'expectedVersion']);

function valuesEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export interface ThreeWayMergePlan {
  merged: Record<string, unknown>;
  conflictingFields: string[];
  autoMergedFields: string[];
  canAutoMerge: boolean;
}

/**
 * Deterministic 3-way field merge:
 * - If only local changed a field (relative to base), keep local value.
 * - If only server changed a field (relative to base), keep server value.
 * - If both changed the same field to the same value, keep it cleanly.
 * - If both changed the same field to different values, report a conflict (never silently overwrite).
 */
export function planSafeMerge(
  base: Record<string, unknown> | null | undefined,
  local: Record<string, unknown>,
  server: Record<string, unknown>
): ThreeWayMergePlan {
  const merged: Record<string, unknown> = { ...server };
  const conflictingFields: string[] = [];
  const autoMergedFields: string[] = [];
  const keys = new Set([...Object.keys(local), ...Object.keys(server)]);

  for (const key of keys) {
    if (IGNORED_MERGE_KEYS.has(key)) continue;
    const hasLocal = Object.prototype.hasOwnProperty.call(local, key);
    if (!hasLocal) continue;

    const localVal = local[key];
    const serverVal = server[key];
    if (valuesEqual(localVal, serverVal)) {
      merged[key] = serverVal;
      continue;
    }

    if (base && Object.prototype.hasOwnProperty.call(base, key)) {
      const baseVal = base[key];
      const localChanged = !valuesEqual(localVal, baseVal);
      const serverChanged = !valuesEqual(serverVal, baseVal);

      if (localChanged && !serverChanged) {
        merged[key] = localVal;
        autoMergedFields.push(key);
        continue;
      }
      if (!localChanged && serverChanged) {
        merged[key] = serverVal;
        continue;
      }
      // Both changed to different values -> explicit conflict
      conflictingFields.push(key);
      continue;
    }

    // Without a baseline snapshot, differing edits must be reviewed by the user
    conflictingFields.push(key);
  }

  return {
    merged,
    conflictingFields,
    autoMergedFields,
    canAutoMerge: conflictingFields.length === 0,
  };
}

export function buildNotificationDedupeKey(
  eventType: string,
  entityId: string,
  recipientId: string
): string {
  return `${eventType}:${entityId}:${recipientId}`;
}

export function getSyncStateLabelFr(state: OutboxOperation['state'] | 'OFFLINE_AVAILABLE'): string {
  switch (state) {
    case 'OFFLINE_AVAILABLE':
      return 'Disponible hors ligne';
    case 'PENDING':
      return 'En attente de synchro';
    case 'SYNCING':
      return 'Synchronisation…';
    case 'SYNCED':
      return 'Synchronisé';
    case 'CONFLICT':
      return 'Conflit à résoudre';
    case 'FAILED':
      return 'Échec de synchro';
  }
}
