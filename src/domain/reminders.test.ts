import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyNotificationCategory,
  daysUntil,
  evaluateDeadline,
  evaluateReminderRules,
  normalizeIntervals,
  shouldNotifyForPreferences,
  type MonitoringSnapshot,
  type ReminderRuleConfig,
} from './reminders';
import { isInsideQuietHours } from '../services/desktopNotifications';

test('daysUntil calculates exact calendar day deltas', () => {
  assert.equal(daysUntil('2026-12-30', '2026-12-22'), 8);
  assert.equal(daysUntil('2026-12-22', '2026-12-22'), 0);
  assert.equal(daysUntil('2026-12-20', '2026-12-22'), -2);
  assert.equal(daysUntil('invalid', '2026-12-22'), null);
});

test('evaluateDeadline detects overdue, upcoming, and ok states', () => {
  assert.deepEqual(evaluateDeadline('2026-12-20', '2026-12-22', 14), { state: 'OVERDUE', daysRemaining: -2 });
  assert.deepEqual(evaluateDeadline('2026-12-28', '2026-12-22', 14), { state: 'UPCOMING', daysRemaining: 6 });
  assert.deepEqual(evaluateDeadline('2027-02-01', '2026-12-22', 14), { state: 'OK', daysRemaining: 41 });
  assert.deepEqual(evaluateDeadline(null, '2026-12-22', 14), { state: 'OK', daysRemaining: null });
});

test('normalizeIntervals sorts descending, deduplicates, and clamps bounds', () => {
  assert.deepEqual(normalizeIntervals([7, 30, 7, -5, 0, 500, 15], 10), [365, 30, 15, 7, 0]);
  assert.deepEqual(normalizeIntervals([], 14), [14]);
  assert.deepEqual(normalizeIntervals(undefined, 21), [21]);
});

test('evaluateReminderRules flags deadlines, stock shortages, and respects disabled rules', () => {
  const snapshot: MonitoringSnapshot = {
    assets: [
      {
        id: 'ast-1',
        code: 'VEH-001',
        name: 'Renault Master',
        nextMaintenanceDate: '2026-12-28',
        technicalInspectionDate: '2026-12-20',
        insuranceExpiry: '2027-06-30',
      },
    ],
    contracts: [
      { id: 'ctr-1', reference: 'CTR-001', title: 'Contrat LogiPort', status: 'ACTIVE', endDate: '2027-01-10', renewalNoticeDays: 30 },
    ],
    employees: [
      { id: 'emp-1', employeeCode: 'EMP-003', fullName: 'Rami Taleb', contractType: 'CDD', contractEndDate: '2027-01-05', status: 'ACTIVE' },
      { id: 'emp-2', employeeCode: 'EMP-001', fullName: 'Youssef Kaci', contractType: 'CDI', contractEndDate: null, status: 'ACTIVE' },
    ],
    documents: [
      { id: 'doc-1', title: 'Attestation assurance', linkedLabel: 'VEH-001', expiresAt: '2026-12-31', isTrashed: false, accessLevel: 'COMPANY' },
      { id: 'doc-2', title: 'Ancien doc', linkedLabel: 'Archive', expiresAt: '2026-12-01', isTrashed: true, accessLevel: 'COMPANY' },
    ],
    stockProducts: [
      { id: 'prd-1', sku: 'ABR-01', name: 'Corindon', availableQty: 20, minQty: 50, unit: 'sac' },
    ],
    invoices: [
      { id: 'inv-1', number: 'FAC-001', customerName: 'MétalEst', dueDate: '2026-12-10', status: 'OVERDUE', remainingMinor: 100000 },
    ],
    tasks: [
      { id: 'tsk-1', title: 'Relancer fournisseur', status: 'DONE', dueDate: '2026-12-01' },
    ],
  };

  const rules: ReminderRuleConfig[] = [
    { ruleKey: 'ASSET_MAINTENANCE', daysAhead: 15, priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
    { ruleKey: 'ASSET_INSPECTION', daysAhead: 30, priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
    { ruleKey: 'ASSET_INSURANCE', daysAhead: 30, priority: 'HIGH', enabled: false, repeatIntervalHours: 24 },
    { ruleKey: 'CONTRACT_EXPIRY', daysAhead: 15, priority: 'HIGH', enabled: true, repeatIntervalHours: 168 },
    { ruleKey: 'EMPLOYEE_CONTRACT_EXPIRY', daysAhead: 30, priority: 'HIGH', enabled: true, repeatIntervalHours: 168 },
    { ruleKey: 'DOCUMENT_EXPIRY', daysAhead: 30, priority: 'MEDIUM', enabled: true, repeatIntervalHours: 168 },
    { ruleKey: 'STOCK_LOW', daysAhead: 0, priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
    { ruleKey: 'INVOICE_DUE', daysAhead: 7, priority: 'URGENT', enabled: true, repeatIntervalHours: 24 },
    { ruleKey: 'TASK_OVERDUE', daysAhead: 0, priority: 'MEDIUM', enabled: true, repeatIntervalHours: 24 },
  ];

  const alerts = evaluateReminderRules(snapshot, rules, '2026-12-22');
  const keys = alerts.map((a) => a.dedupeKey);

  assert.equal(alerts.length, 7);
  assert.ok(keys.some((k) => k.startsWith('AUTO:ASSET_MAINT:ast-1:UPCOMING')));
  assert.ok(keys.some((k) => k.startsWith('AUTO:ASSET_INSP:ast-1:OVERDUE')));
  assert.ok(keys.some((k) => k.startsWith('AUTO:CONTRACT:ctr-1:UPCOMING')));
  assert.ok(keys.some((k) => k.startsWith('AUTO:EMP_CONTRACT:emp-1:UPCOMING')));
  assert.ok(keys.some((k) => k.startsWith('AUTO:DOC_EXPIRY:doc-1:UPCOMING')));
  assert.ok(keys.some((k) => k.startsWith('AUTO:STOCK_LOW:prd-1')));
  assert.ok(keys.some((k) => k.startsWith('AUTO:INV_DUE:inv-1:OVERDUE')));
  assert.ok(!keys.some((k) => k.includes('tsk-1')));
  assert.ok(!keys.some((k) => k.includes('doc-2')));
  assert.ok(!keys.some((k) => k.startsWith('AUTO:ASSET_INS:')));
});

test('multi-interval schedule picks tightest threshold and produces stable dedupe keys per interval', () => {
  const snapshot: MonitoringSnapshot = {
    assets: [],
    contracts: [
      { id: 'ctr-7d', reference: 'CTR-007', title: 'Accord maintenance', status: 'ACTIVE', endDate: '2026-12-29', renewalNoticeDays: 0 },
      { id: 'ctr-30d', reference: 'CTR-030', title: 'Contrat annuel', status: 'ACTIVE', endDate: '2027-01-21', renewalNoticeDays: 0 },
    ],
    employees: [],
    documents: [],
    stockProducts: [
      { id: 'prd-out', sku: 'EPX-00', name: 'Résine Époxy', availableQty: 0, minQty: 15, unit: 'L' },
      { id: 'prd-low', sku: 'DUR-01', name: 'Durcisseur', availableQty: 4, minQty: 10, unit: 'L' },
    ],
    invoices: [],
    tasks: [],
    projects: [
      { id: 'prj-1', reference: 'PRJ-01', name: 'Hangar A', status: 'IN_PROGRESS', dueDate: '2026-12-25', progressPercent: 65 },
      { id: 'prj-done', reference: 'PRJ-02', name: 'Atelier B', status: 'COMPLETED', dueDate: '2026-12-20', progressPercent: 100 },
    ],
    calendarEvents: [
      { id: 'ev-1', title: 'Visite chantier Oran', startAt: '2026-12-22T10:30:00Z', location: 'Zone ind.', reminderMinutes: 60 },
    ],
    leaveRequests: [
      { id: 'lv-1', employeeName: 'Nadia Benali', leaveType: 'ANNUAL', startDate: '2026-12-26', endDate: '2026-12-30', status: 'PENDING' },
    ],
  };

  const rules: ReminderRuleConfig[] = [
    { ruleKey: 'CONTRACT_EXPIRY', daysAhead: 30, intervalsDays: [30, 15, 7, 3, 0], overdueEnabled: true, priority: 'HIGH', enabled: true, repeatIntervalHours: 168 },
    { ruleKey: 'STOCK_OUT', daysAhead: 0, priority: 'URGENT', enabled: true, repeatIntervalHours: 12 },
    { ruleKey: 'STOCK_LOW', daysAhead: 0, priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
    { ruleKey: 'PROJECT_DEADLINE', daysAhead: 15, intervalsDays: [15, 7, 3, 0], overdueEnabled: true, priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
    { ruleKey: 'CALENDAR_EVENT', daysAhead: 1, priority: 'MEDIUM', enabled: true, repeatIntervalHours: 12 },
    { ruleKey: 'LEAVE_REQUEST_PENDING', daysAhead: 7, priority: 'MEDIUM', enabled: true, repeatIntervalHours: 24 },
  ];

  const run1 = evaluateReminderRules(snapshot, rules, '2026-12-22', '2026-12-22T08:00:00Z');
  const run2 = evaluateReminderRules(snapshot, rules, '2026-12-22', '2026-12-22T09:00:00Z');

  // Same interval produces identical dedupe keys across repeated checks
  assert.deepEqual(run1.map((a) => a.dedupeKey), run2.map((a) => a.dedupeKey));

  const ctr7 = run1.find((a) => a.linkedId === 'ctr-7d');
  const ctr30 = run1.find((a) => a.linkedId === 'ctr-30d');
  assert.equal(ctr7?.intervalDays, 7);
  assert.equal(ctr7?.dedupeKey, 'AUTO:CONTRACT:ctr-7d:UPCOMING:INT_7');
  assert.equal(ctr30?.intervalDays, 30);
  assert.equal(ctr30?.dedupeKey, 'AUTO:CONTRACT:ctr-30d:UPCOMING:INT_30');

  // Stock out emits STOCK_OUT only (no duplicate STOCK_LOW for same empty item)
  const prdOutAlerts = run1.filter((a) => a.linkedId === 'prd-out');
  assert.equal(prdOutAlerts.length, 1);
  assert.equal(prdOutAlerts[0].ruleKey, 'STOCK_OUT');
  assert.equal(prdOutAlerts[0].priority, 'URGENT');

  // Low stock emits STOCK_LOW
  const prdLowAlerts = run1.filter((a) => a.linkedId === 'prd-low');
  assert.equal(prdLowAlerts.length, 1);
  assert.equal(prdLowAlerts[0].ruleKey, 'STOCK_LOW');

  // Active project due in 3 days emits INT_3; completed project emits nothing
  const prjAlert = run1.find((a) => a.linkedId === 'prj-1');
  assert.equal(prjAlert?.intervalDays, 3);
  assert.equal(prjAlert?.linkedModule, 'projects');
  assert.equal(run1.some((a) => a.linkedId === 'prj-done'), false);

  // Calendar event and pending leave request emit alerts
  assert.ok(run1.some((a) => a.ruleKey === 'CALENDAR_EVENT' && a.linkedId === 'ev-1'));
  assert.ok(run1.some((a) => a.ruleKey === 'LEAVE_REQUEST_PENDING' && a.linkedId === 'lv-1'));
});

test('category classification, preference filtering, and quiet hours work deterministically', () => {
  assert.equal(classifyNotificationCategory('stock', 'HIGH', 'Stock bas'), 'STOCK');
  assert.equal(classifyNotificationCategory('finance', 'URGENT', 'Facture échue'), 'FINANCE');
  assert.equal(classifyNotificationCategory('hr', 'MEDIUM', 'Fin de contrat'), 'HR');
  assert.equal(classifyNotificationCategory('contracts', 'URGENT', 'Contrat expiré'), 'URGENT');
  assert.equal(classifyNotificationCategory('assets', 'HIGH', 'Maintenance proche'), 'DEADLINE');

  assert.equal(
    shouldNotifyForPreferences('MEDIUM', 'STOCK', { minPriority: 'HIGH', categories: { STOCK: true } }),
    false
  );
  assert.equal(
    shouldNotifyForPreferences('HIGH', 'STOCK', { minPriority: 'HIGH', categories: { STOCK: false } }),
    false
  );
  assert.equal(
    shouldNotifyForPreferences('URGENT', 'FINANCE', { minPriority: 'HIGH', categories: { FINANCE: true } }),
    true
  );

  // Overnight quiet hours 22:00 -> 07:00
  assert.equal(isInsideQuietHours({ quietHoursEnabled: true, quietStartHour: 22, quietEndHour: 7 }, 23), true);
  assert.equal(isInsideQuietHours({ quietHoursEnabled: true, quietStartHour: 22, quietEndHour: 7 }, 6), true);
  assert.equal(isInsideQuietHours({ quietHoursEnabled: true, quietStartHour: 22, quietEndHour: 7 }, 14), false);
  assert.equal(isInsideQuietHours({ quietHoursEnabled: false, quietStartHour: 22, quietEndHour: 7 }, 23), false);
});
