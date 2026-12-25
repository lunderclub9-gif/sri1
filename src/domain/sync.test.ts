import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getOfflineBoundary,
  isActionAllowedOffline,
  enqueueUniqueOperation,
  computeRetryDelayMs,
  isOperationDueForRetry,
  getConflictStrategy,
  planSafeMerge,
  buildNotificationDedupeKey,
  getSyncStateLabelFr,
} from './sync';
import { isNotificationSnoozed, filterActiveUnreadNotifications } from './reminders';

test('offline boundaries require server confirmation for approvals, finance, stock, and payroll', () => {
  assert.equal(getOfflineBoundary('TASK_STATUS'), 'QUEUE_ALLOWED');
  assert.equal(getOfflineBoundary('NOTE_CREATE'), 'QUEUE_ALLOWED');
  assert.equal(getOfflineBoundary('CALENDAR_EVENT_CREATE'), 'QUEUE_ALLOWED');
  assert.equal(getOfflineBoundary('EMPLOYEE_CREATE'), 'QUEUE_ALLOWED');
  assert.equal(getOfflineBoundary('EMPLOYEE_UPDATE'), 'QUEUE_ALLOWED');
  assert.equal(getOfflineBoundary('PROJECT_CREATE'), 'QUEUE_ALLOWED');
  assert.equal(getOfflineBoundary('DOCUMENT_UPLOAD'), 'QUEUE_ALLOWED');
  assert.equal(getOfflineBoundary('APPROVAL_DECISION'), 'SERVER_REQUIRED');
  assert.equal(getOfflineBoundary('FINANCE_TRANSACTION'), 'SERVER_REQUIRED');
  assert.equal(getOfflineBoundary('STOCK_MOVEMENT'), 'SERVER_REQUIRED');
  assert.equal(getOfflineBoundary('PAYROLL_OPERATION'), 'SERVER_REQUIRED');
  assert.equal(isActionAllowedOffline('EMPLOYEE_CREATE'), true);
  assert.equal(isActionAllowedOffline('PAYROLL_OPERATION'), false);
});

test('enqueueUniqueOperation prevents duplicate retry keys', () => {
  const op = {
    idempotencyKey: 'op_1',
    entityType: 'NOTE_CREATE' as const,
    method: 'POST' as const,
    endpoint: '/api/notes',
    payload: { title: 'Test' },
    label: 'Nouvelle note',
    state: 'PENDING' as const,
    attempts: 0,
    errorMessage: null,
    createdAt: '2026-12-22T00:00:00.000Z',
  };
  const q1 = enqueueUniqueOperation([], op);
  const q2 = enqueueUniqueOperation(q1, op);
  assert.equal(q2.length, 1);
});

test('exponential backoff scales cleanly and respects 5 minute cap', () => {
  assert.equal(computeRetryDelayMs(0), 0);
  assert.equal(computeRetryDelayMs(1), 2_000);
  assert.equal(computeRetryDelayMs(2), 4_000);
  assert.equal(computeRetryDelayMs(3), 8_000);
  assert.equal(computeRetryDelayMs(10), 300_000);
  assert.equal(computeRetryDelayMs(99), 300_000);
});

test('isOperationDueForRetry skips conflicted/synced/syncing ops and honors nextRetryAt', () => {
  const now = Date.parse('2026-12-24T12:00:00.000Z');
  assert.equal(isOperationDueForRetry({ state: 'PENDING' }, now), true);
  assert.equal(isOperationDueForRetry({ state: 'CONFLICT' }, now), false);
  assert.equal(isOperationDueForRetry({ state: 'SYNCED' }, now), false);
  assert.equal(isOperationDueForRetry({ state: 'SYNCING' }, now), false);
  assert.equal(isOperationDueForRetry({ state: 'FAILED', nextRetryAt: '2026-12-24T12:05:00.000Z' }, now), false);
  assert.equal(isOperationDueForRetry({ state: 'FAILED', nextRetryAt: '2026-12-24T11:59:00.000Z' }, now), true);
});

test('planSafeMerge auto-merges disjoint field edits and flags true conflicts', () => {
  const base = { fullName: 'Ali Benali', phone: '0550-01', department: 'Chantier' };
  const local = { fullName: 'Ali Benali', phone: '0550-99', department: 'Chantier' };
  const server = { fullName: 'Ali Benali', phone: '0550-01', department: 'Atelier' };
  const merged = planSafeMerge(base, local, server);
  assert.equal(merged.canAutoMerge, true);
  assert.deepEqual(merged.autoMergedFields, ['phone']);
  assert.equal(merged.merged.phone, '0550-99');
  assert.equal(merged.merged.department, 'Atelier');

  const conflictServer = { fullName: 'Ali Benali', phone: '0550-77', department: 'Chantier' };
  const conflict = planSafeMerge(base, local, conflictServer);
  assert.equal(conflict.canAutoMerge, false);
  assert.deepEqual(conflict.conflictingFields, ['phone']);

  // Without baseline, differing edits require explicit review
  const noBase = planSafeMerge(null, local, conflictServer);
  assert.equal(noBase.canAutoMerge, false);
  assert.deepEqual(noBase.conflictingFields, ['phone']);
});

test('conflict strategy, notification deduplication keys, and French sync labels match spec', () => {
  assert.equal(getConflictStrategy('finance'), 'STRICT_TRANSACTION');
  assert.equal(getConflictStrategy('stock'), 'STRICT_TRANSACTION');
  assert.equal(getConflictStrategy('approval'), 'STRICT_TRANSACTION');
  assert.equal(getConflictStrategy('payroll'), 'STRICT_TRANSACTION');
  assert.equal(getConflictStrategy('employee'), 'SAFE_MERGE');
  assert.equal(getConflictStrategy('task'), 'SAFE_MERGE');
  assert.equal(
    buildNotificationDedupeKey('TASK_ASSIGNED', 't-42', 'u-7'),
    'TASK_ASSIGNED:t-42:u-7'
  );
  assert.equal(getSyncStateLabelFr('OFFLINE_AVAILABLE'), 'Disponible hors ligne');
  assert.equal(getSyncStateLabelFr('CONFLICT'), 'Conflit à résoudre');
});

test('snoozed and completed notifications are excluded from active unread list', () => {
  const now = '2026-12-24T12:00:00.000Z';
  assert.equal(isNotificationSnoozed('2026-12-24T13:00:00.000Z', now), true);
  assert.equal(isNotificationSnoozed('2026-12-24T11:00:00.000Z', now), false);
  assert.equal(isNotificationSnoozed(null, now), false);

  const items = [
    { id: '1', isRead: false, isArchived: false, snoozedUntil: null, completedAt: null },
    { id: '2', isRead: false, isArchived: false, snoozedUntil: '2026-12-24T14:00:00.000Z', completedAt: null },
    { id: '3', isRead: false, isArchived: false, snoozedUntil: null, completedAt: '2026-12-24T10:00:00.000Z' },
    { id: '4', isRead: false, isArchived: false, snoozedUntil: '2026-12-24T08:00:00.000Z', completedAt: null },
  ];
  const active = filterActiveUnreadNotifications(items, now).map((i) => i.id);
  assert.deepEqual(active, ['1', '4']);
});

