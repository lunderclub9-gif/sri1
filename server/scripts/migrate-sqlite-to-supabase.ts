/**
 * REVÊTEMENT — Migration fiable SQLite → Supabase (PostgreSQL + Private Storage)
 *
 * Usage:
 *   Dry-run (aucune écriture, vérifie la source et génère le rapport):
 *     npx tsx server/scripts/migrate-sqlite-to-supabase.ts --dry-run
 *
 *   Migration réelle (crée automatiquement une sauvegarde SQLite + fichiers avant envoi):
 *     SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run migrate:supabase
 *
 * Toutes les clés primaires UUID sont déterministes (SHA-256 -> UUID v5-like) à partir
 * des identifiants SQLite d'origine, ce qui rend la migration idempotente et relançable.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createDatabaseBackup, getDb, UPLOAD_DIR } from '../db';
import {
  isSupabaseConfigured,
  supabaseCount,
  supabaseHealthCheck,
  supabaseUploadObject,
  supabaseUpsert,
} from '../supabase';

const dryRun = process.argv.includes('--dry-run');
const verifyOnly = process.argv.includes('--verify-only');

function deterministicUuid(namespace: string, legacyId: string): string {
  const hash = crypto.createHash('sha256').update(`${namespace}:${legacyId}`).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `4${hash.slice(13, 16)}`,
    `${((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16)}${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}

async function main() {
  const db = getDb();
  const companyRow = db.prepare("SELECT * FROM company_settings WHERE id = 'default'").get() as Record<string, unknown>;
  if (!companyRow) {
    throw new Error('Table company_settings vide — rien à migrer.');
  }
  const companyId = deterministicUuid('company', 'default');

  const counts = {
    activities: (db.prepare('SELECT COUNT(*) AS c FROM activities').get() as { c: number }).c,
    partners: (db.prepare('SELECT COUNT(*) AS c FROM partners').get() as { c: number }).c,
    projects: (db.prepare('SELECT COUNT(*) AS c FROM projects').get() as { c: number }).c,
    project_activities: (db.prepare('SELECT COUNT(*) AS c FROM project_activities').get() as { c: number }).c,
    project_phases: (db.prepare('SELECT COUNT(*) AS c FROM project_phases').get() as { c: number }).c,
    work_logs: (db.prepare('SELECT COUNT(*) AS c FROM work_logs').get() as { c: number }).c,
    inspections: (db.prepare('SELECT COUNT(*) AS c FROM inspections').get() as { c: number }).c,
    bank_accounts: (db.prepare('SELECT COUNT(*) AS c FROM bank_accounts').get() as { c: number }).c,
    invoices: (db.prepare('SELECT COUNT(*) AS c FROM invoices').get() as { c: number }).c,
    invoice_lines: (db.prepare('SELECT COUNT(*) AS c FROM invoice_lines').get() as { c: number }).c,
    expenses: (db.prepare('SELECT COUNT(*) AS c FROM expenses').get() as { c: number }).c,
    stock_products: (db.prepare('SELECT COUNT(*) AS c FROM stock_products').get() as { c: number }).c,
    stock_movements: (db.prepare('SELECT COUNT(*) AS c FROM stock_movements').get() as { c: number }).c,
    purchase_orders: (db.prepare('SELECT COUNT(*) AS c FROM purchase_orders').get() as { c: number }).c,
    calendar_events: (db.prepare('SELECT COUNT(*) AS c FROM calendar_events').get() as { c: number }).c,
    employees: (db.prepare('SELECT COUNT(*) AS c FROM employees').get() as { c: number }).c,
    leave_requests: (db.prepare('SELECT COUNT(*) AS c FROM leave_requests').get() as { c: number }).c,
    assets: (db.prepare('SELECT COUNT(*) AS c FROM assets').get() as { c: number }).c,
    maintenance_records: (db.prepare('SELECT COUNT(*) AS c FROM maintenance_records').get() as { c: number }).c,
    contracts: (db.prepare('SELECT COUNT(*) AS c FROM contracts').get() as { c: number }).c,
    documents: (db.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c,
    notifications: (db.prepare('SELECT COUNT(*) AS c FROM notifications').get() as { c: number }).c,
    notification_rules: (db.prepare('SELECT COUNT(*) AS c FROM notification_rules').get() as { c: number }).c,
    audit_events: (db.prepare('SELECT COUNT(*) AS c FROM audit_events').get() as { c: number }).c,
  };

  console.log('=== AUDIT SOURCE SQLITE ===');
  console.table(counts);

  if (dryRun) {
    console.log('Mode --dry-run terminé : aucune donnée envoyée à Supabase.');
    return;
  }

  if (!isSupabaseConfigured()) {
    throw new Error(
      'Variables SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY manquantes. Exécutez avec --dry-run ou renseignez .env.'
    );
  }

  const health = await supabaseHealthCheck();
  if (!health.reachable) {
    throw new Error(`Impossible de joindre Supabase : ${health.error}`);
  }

  if (verifyOnly) {
    console.log('Mode --verify-only : contrôle des compteurs distants uniquement.');
  } else {
    // Mandatory safety backup before migration
    const safety = await createDatabaseBackup('pre_supabase_migration');
    console.log(`Sauvegarde de sécurité créée : ${safety.fileName} (${safety.uploadedFileCount} fichiers joints).`);
  }

  if (!verifyOnly) {

  // 1. Company
  await supabaseUpsert('companies', [
    {
      id: companyId,
      company_name: String(companyRow.company_name),
      legal_form: String(companyRow.legal_form),
      tax_id: String(companyRow.tax_id),
      address: String(companyRow.address),
      phone: String(companyRow.phone),
      email: String(companyRow.email),
      currency: String(companyRow.currency),
      default_tva_bps: Number(companyRow.default_tva_bps),
      default_language: String(companyRow.default_language),
      offline_note_drafts: Number(companyRow.offline_note_drafts ?? 1) === 1,
      auto_backup_enabled: Number(companyRow.auto_backup_enabled ?? 1) === 1,
      auto_backup_interval_hours: Number(companyRow.auto_backup_interval_hours ?? 24),
    },
  ]);

  // 2. Activities
  const activities = db.prepare('SELECT * FROM activities').all().map((a) => ({
    id: deterministicUuid('activity', String(a.id)),
    company_id: companyId,
    activity_key: String(a.activity_key),
    display_name: String(a.display_name),
    description: String(a.description || ''),
    color_hex: String(a.color_hex || '#38BDF8'),
    icon_tag: String(a.icon_tag || 'Layers'),
    is_active: Number(a.is_active) === 1,
    is_archived: Number(a.is_archived) === 1,
    sort_order: Number(a.sort_order),
    legacy_id: String(a.id),
  }));
  await supabaseUpsert('activities', activities, 'company_id,activity_key');

  // 3. Partners
  const partners = db.prepare('SELECT * FROM partners').all().map((p) => ({
    id: deterministicUuid('partner', String(p.id)),
    company_id: companyId,
    kind: String(p.kind),
    code: String(p.code),
    name: String(p.name),
    sector: String(p.sector || ''),
    contact_name: String(p.contact_name || ''),
    email: String(p.email || ''),
    phone: String(p.phone || ''),
    address: String(p.address || ''),
    tax_id: String(p.tax_id || ''),
    notes: String(p.notes || ''),
    is_archived: Number(p.is_archived) === 1,
    legacy_id: String(p.id),
  }));
  await supabaseUpsert('partners', partners, 'company_id,code');

  // 4. Bank accounts
  const bankAccounts = db.prepare('SELECT * FROM bank_accounts').all().map((b) => ({
    id: deterministicUuid('bank_account', String(b.id)),
    company_id: companyId,
    name: String(b.name),
    kind: String(b.kind),
    iban: String(b.iban || ''),
    currency: String(b.currency || 'DZD'),
    balance_minor: Number(b.balance_minor),
    legacy_id: String(b.id),
  }));
  await supabaseUpsert('bank_accounts', bankAccounts);

  // 5. Stock & Procurement
  const products = db.prepare('SELECT * FROM stock_products').all().map((s) => ({
    id: deterministicUuid('stock_product', String(s.id)),
    company_id: companyId,
    sku: String(s.sku),
    name: String(s.name),
    category: String(s.category),
    unit: String(s.unit),
    warehouse: String(s.warehouse),
    available_qty: Number(s.available_qty),
    reserved_qty: Number(s.reserved_qty),
    min_qty: Number(s.min_qty),
    unit_cost_minor: Number(s.unit_cost_minor),
    consumption_per_m2: Number(s.consumption_per_m2),
    coats_default: Number(s.coats_default),
    supplier_id: s.supplier_id ? deterministicUuid('partner', String(s.supplier_id)) : null,
    legacy_id: String(s.id),
  }));
  await supabaseUpsert('stock_products', products, 'company_id,sku');

  // 6. Employees & Leave Requests
  const employees = db.prepare('SELECT * FROM employees').all().map((e) => ({
    id: deterministicUuid('employee', String(e.id)),
    company_id: companyId,
    employee_code: String(e.employee_code),
    full_name: String(e.full_name),
    role_title: String(e.role_title),
    department: String(e.department),
    contract_type: String(e.contract_type),
    contract_end_date: e.contract_end_date ? String(e.contract_end_date) : null,
    phone: String(e.phone || ''),
    email: String(e.email || ''),
    hire_date: String(e.hire_date),
    status: String(e.status),
    skills: String(e.skills || ''),
    assigned_project: e.assigned_project ? String(e.assigned_project) : null,
    attendance_rate: Number(e.attendance_rate),
    legacy_id: String(e.id),
  }));
  await supabaseUpsert('employees', employees, 'company_id,employee_code');

  const leaves = db.prepare('SELECT * FROM leave_requests').all().map((l) => ({
    id: deterministicUuid('leave', String(l.id)),
    company_id: companyId,
    employee_id: deterministicUuid('employee', String(l.employee_id)),
    leave_type: String(l.leave_type),
    start_date: String(l.start_date),
    end_date: String(l.end_date),
    status: String(l.status),
    reason: String(l.reason || ''),
    legacy_id: String(l.id),
  }));
  await supabaseUpsert('leave_requests', leaves);

  // 7. Assets & Maintenance
  const assets = db.prepare('SELECT * FROM assets').all().map((a) => ({
    id: deterministicUuid('asset', String(a.id)),
    company_id: companyId,
    code: String(a.code),
    name: String(a.name),
    kind: String(a.kind),
    category: String(a.category),
    registration_number: String(a.registration_number || ''),
    condition_state: String(a.condition_state),
    assigned_to: String(a.assigned_to || ''),
    usage_hours_or_km: Number(a.usage_hours_or_km),
    usage_unit: String(a.usage_unit),
    next_maintenance_date: String(a.next_maintenance_date),
    technical_inspection_date: a.technical_inspection_date ? String(a.technical_inspection_date) : null,
    insurance_expiry: a.insurance_expiry ? String(a.insurance_expiry) : null,
    total_cost_minor: Number(a.total_cost_minor),
    notes: String(a.notes || ''),
    legacy_id: String(a.id),
  }));
  await supabaseUpsert('assets', assets, 'company_id,code');

  const maint = db.prepare('SELECT * FROM maintenance_records').all().map((m) => ({
    id: deterministicUuid('maintenance', String(m.id)),
    company_id: companyId,
    asset_id: deterministicUuid('asset', String(m.asset_id)),
    service_date: String(m.service_date),
    kind: String(m.kind),
    description: String(m.description),
    cost_minor: Number(m.cost_minor),
    provider: String(m.provider || ''),
    legacy_id: String(m.id),
  }));
  await supabaseUpsert('maintenance_records', maint);

  // 8. Documents + Binary Uploads to Private Supabase Storage
  const docRows = db.prepare('SELECT * FROM documents').all();
  let uploadedStorageCount = 0;
  const docsPayload = [];
  for (const d of docRows) {
    const docUuid = deterministicUuid('document', String(d.id));
    let storagePath: string | null = null;
    if (d.stored_path) {
      const localPath = path.resolve(UPLOAD_DIR, path.basename(String(d.stored_path)));
      if (localPath.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(localPath)) {
        const buffer = fs.readFileSync(localPath);
        const objectPath = `${companyId}/${String(d.access_level)}/${docUuid}/${path.basename(String(d.stored_path))}`;
        await supabaseUploadObject(objectPath, buffer, String(d.mime_type));
        storagePath = objectPath;
        uploadedStorageCount += 1;
      }
    }
    docsPayload.push({
      id: docUuid,
      company_id: companyId,
      title: String(d.title),
      category: String(d.category),
      file_name: String(d.file_name),
      storage_path: storagePath,
      mime_type: String(d.mime_type),
      size_bytes: Number(d.size_bytes),
      linked_type: String(d.linked_type),
      linked_id: d.linked_id ? String(d.linked_id) : null,
      linked_label: d.linked_label ? String(d.linked_label) : null,
      version: Number(d.version),
      uploaded_by: String(d.uploaded_by),
      access_level: String(d.access_level),
      is_archived: Number(d.is_archived) === 1,
      is_trashed: Number(d.is_trashed) === 1,
      expires_at: d.expires_at ? String(d.expires_at) : null,
      description: String(d.description || ''),
      tags: String(d.tags || ''),
      legacy_id: String(d.id),
    });
  }
  await supabaseUpsert('documents', docsPayload);

  // 9. Notifications & Rules
  const rules = db.prepare('SELECT * FROM notification_rules').all().map((r) => ({
    company_id: companyId,
    rule_key: String(r.rule_key),
    label: String(r.label),
    description: String(r.description),
    days_ahead: Number(r.days_ahead),
    priority: String(r.priority),
    enabled: Number(r.enabled) === 1,
    repeat_interval_hours: Number(r.repeat_interval_hours),
    last_run_at: r.last_run_at ? String(r.last_run_at) : null,
  }));
  await supabaseUpsert('notification_rules', rules, 'company_id,rule_key');

  const notifs = db.prepare('SELECT * FROM notifications').all().map((n) => ({
    id: deterministicUuid('notification', String(n.id)),
    company_id: companyId,
    dedupe_key: String(n.dedupe_key),
    recipient_role: String(n.recipient_role),
    title: String(n.title),
    summary: String(n.summary),
    priority: String(n.priority),
    is_read: Number(n.is_read) === 1,
    is_archived: Number(n.is_archived) === 1,
    sensitive: Number(n.sensitive) === 1,
    linked_module: String(n.linked_module),
    linked_id: n.linked_id ? String(n.linked_id) : null,
    legacy_id: String(n.id),
  }));
  await supabaseUpsert('notifications', notifs, 'company_id,dedupe_key');

  // 10. Calendar events (no auth.users FK required)
  const events = db.prepare('SELECT * FROM calendar_events').all().map((ev) => ({
    id: deterministicUuid('calendar_event', String(ev.id)),
    company_id: companyId,
    title: String(ev.title),
    description: String(ev.description || ''),
    start_at: String(ev.start_at),
    end_at: String(ev.end_at || ev.start_at),
    location: String(ev.location || ''),
    project_id: null,
    participants: String(ev.participants || ''),
    reminder_minutes: Number(ev.reminder_minutes ?? 30),
    created_by: String(ev.created_by || 'ERP'),
    legacy_id: String(ev.id),
  }));
  await supabaseUpsert('calendar_events', events);

  // 11. Document version history (linked to migrated documents)
  const docVersions = db.prepare('SELECT * FROM document_versions').all();
  const versionsPayload = [];
  for (const v of docVersions) {
    const verUuid = deterministicUuid('document_version', String(v.id));
    const docUuid = deterministicUuid('document', String(v.document_id));
    const parentDoc = docRows.find((d) => String(d.id) === String(v.document_id));
    const accessLevel = parentDoc ? String(parentDoc.access_level) : 'COMPANY';
    let verStoragePath: string | null = null;
    if (v.stored_path) {
      const localPath = path.resolve(UPLOAD_DIR, path.basename(String(v.stored_path)));
      if (localPath.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(localPath)) {
        const buffer = fs.readFileSync(localPath);
        const objectPath = `${companyId}/${accessLevel}/${docUuid}/versions/${path.basename(String(v.stored_path))}`;
        await supabaseUploadObject(objectPath, buffer, String(v.mime_type));
        verStoragePath = objectPath;
        uploadedStorageCount += 1;
      }
    }
    versionsPayload.push({
      id: verUuid,
      company_id: companyId,
      document_id: docUuid,
      version: Number(v.version),
      file_name: String(v.file_name),
      storage_path: verStoragePath,
      mime_type: String(v.mime_type),
      size_bytes: Number(v.size_bytes),
      uploaded_by: String(v.uploaded_by),
      change_note: String(v.change_note || ''),
      legacy_id: String(v.id),
    });
  }
  await supabaseUpsert('document_versions', versionsPayload);

  console.log(`Fichiers binaires téléversés vers Storage privé : ${uploadedStorageCount}`);
  } // end !verifyOnly

  // 12. Post-migration integrity verification (local vs remote counts)
  const checkTables: Array<keyof typeof counts> = [
    'activities',
    'partners',
    'bank_accounts',
    'stock_products',
    'employees',
    'leave_requests',
    'assets',
    'maintenance_records',
    'calendar_events',
    'documents',
    'notifications',
    'notification_rules',
  ];
  const verification: Record<string, { sqlite: number; supabase: number; status: string }> = {};
  let mismatches = 0;
  for (const tbl of checkTables) {
    const remote = await supabaseCount(tbl);
    const local = counts[tbl];
    const ok = remote >= local;
    if (!ok) mismatches += 1;
    verification[tbl] = { sqlite: local, supabase: remote, status: ok ? 'OK' : 'MISMATCH' };
  }

  console.log('=== VÉRIFICATION POST-MIGRATION ===');
  console.table(verification);
  if (mismatches > 0) {
    throw new Error(`${mismatches} table(s) présentent moins de lignes dans Supabase que dans SQLite.`);
  }
  console.log(
    'NOTE : Les profils utilisateurs (auth.users -> public.profiles), chantiers, factures, tâches, notes, approbations et contrats liés aux UUID auth.users doivent être migrés après création des comptes Supabase Auth.'
  );
}

main().catch((err) => {
  console.error('Échec migration Supabase :', err instanceof Error ? err.message : err);
  process.exit(1);
});
