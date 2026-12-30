import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_SCF_ACCOUNTS } from '../src/domain/accounting';
import { DEFAULT_ALGERIAN_TAX_RULES } from '../src/domain/algerianTax';

export const DATA_DIR = path.resolve(process.env.REVETEMENT_DATA_DIR || './data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = path.join(DATA_DIR, 'revetement.sqlite');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = new DatabaseSync(DB_PATH, { enableForeignKeyConstraints: true });
    dbInstance.exec('PRAGMA journal_mode = WAL;');
    dbInstance.exec('PRAGMA synchronous = NORMAL;');
    dbInstance.exec('PRAGMA foreign_keys = ON;');
    initSchema(dbInstance);
    runMigrations(dbInstance);
    seedIfEmpty(dbInstance);
    seedUpgradeDefaults(dbInstance);
  }
  return dbInstance;
}

export function closeAndResetDbForRestore(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export interface BackupManifestFile {
  name: string;
  sizeBytes: number;
  sha256: string;
}

export interface BackupManifest {
  fileName: string;
  dbSha256: string;
  dbSizeBytes: number;
  createdAt: string;
  uploadsDirName: string | null;
  uploadedFiles: BackupManifestFile[];
}

function getBackupPaths(fileName: string) {
  const safeName = path.basename(fileName);
  const dbPath = path.resolve(BACKUP_DIR, safeName);
  const manifestPath = path.resolve(BACKUP_DIR, `${safeName}.manifest.json`);
  const filesDirName = `${safeName}.files`;
  const filesDirPath = path.resolve(BACKUP_DIR, filesDirName);
  return { safeName, dbPath, manifestPath, filesDirName, filesDirPath };
}

function sha256File(filePath: string): { sha256: string; sizeBytes: number } {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    sizeBytes: buf.length,
  };
}

export async function createDatabaseBackup(
  label = 'manual'
): Promise<{ fileName: string; sizeBytes: number; sha256: string; createdAt: string; uploadedFileCount: number }> {
  const db = getDb();
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'backup';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `revetement_${safeLabel}_${stamp}.sqlite`;
  const { dbPath: targetPath, manifestPath, filesDirName, filesDirPath } = getBackupPaths(fileName);
  if (!targetPath.startsWith(BACKUP_DIR + path.sep)) {
    throw new Error('Chemin de sauvegarde invalide');
  }

  await sqliteBackup(db, targetPath);
  const { sha256: dbSha256, sizeBytes: dbSizeBytes } = sha256File(targetPath);

  // Mirror uploaded documents alongside the SQLite backup with SHA-256 manifest
  const uploadedFiles: BackupManifestFile[] = [];
  if (fs.existsSync(UPLOAD_DIR)) {
    const entries = fs.readdirSync(UPLOAD_DIR, { withFileTypes: true }).filter((e) => e.isFile());
    if (entries.length > 0) {
      fs.mkdirSync(filesDirPath, { recursive: true });
      for (const entry of entries) {
        const src = path.resolve(UPLOAD_DIR, entry.name);
        const dst = path.resolve(filesDirPath, entry.name);
        if (!src.startsWith(UPLOAD_DIR + path.sep) || !dst.startsWith(filesDirPath + path.sep)) continue;
        fs.copyFileSync(src, dst);
        const meta = sha256File(dst);
        uploadedFiles.push({ name: entry.name, sizeBytes: meta.sizeBytes, sha256: meta.sha256 });
      }
    }
  }

  const createdAt = new Date().toISOString();
  const manifest: BackupManifest = {
    fileName,
    dbSha256,
    dbSizeBytes,
    createdAt,
    uploadsDirName: uploadedFiles.length > 0 ? filesDirName : null,
    uploadedFiles,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const totalSizeBytes = dbSizeBytes + uploadedFiles.reduce((s, f) => s + f.sizeBytes, 0);
  db.prepare(
    'INSERT INTO backup_records (file_name, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?)'
  ).run(fileName, totalSizeBytes, dbSha256, createdAt);
  return { fileName, sizeBytes: totalSizeBytes, sha256: dbSha256, createdAt, uploadedFileCount: uploadedFiles.length };
}

export function verifyBackupIntegrity(fileName: string): {
  valid: boolean;
  tableCount: number;
  projectCount: number;
  foreignKeyViolations: number;
  sha256: string;
  uploadedFilesChecked: number;
  missingOrCorruptFiles: string[];
} {
  const { dbPath: targetPath, manifestPath, filesDirPath } = getBackupPaths(fileName);
  if (!targetPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(targetPath)) {
    throw new Error('Sauvegarde introuvable');
  }
  const { sha256 } = sha256File(targetPath);

  let manifestValid = true;
  let uploadedFilesChecked = 0;
  const missingOrCorruptFiles: string[] = [];

  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
      if (manifest.dbSha256 && manifest.dbSha256 !== sha256) {
        manifestValid = false;
      }
      for (const f of manifest.uploadedFiles || []) {
        uploadedFilesChecked += 1;
        const safeFile = path.resolve(filesDirPath, path.basename(f.name));
        if (!safeFile.startsWith(filesDirPath + path.sep) || !fs.existsSync(safeFile)) {
          missingOrCorruptFiles.push(f.name);
          continue;
        }
        const meta = sha256File(safeFile);
        if (meta.sha256 !== f.sha256) {
          missingOrCorruptFiles.push(f.name);
        }
      }
    } catch {
      manifestValid = false;
    }
  }

  let checkOk = false;
  let tableCount = 0;
  let projectCount = 0;
  let foreignKeyViolations = 0;
  let testDb: DatabaseSync | null = null;
  try {
    testDb = new DatabaseSync(targetPath, { readOnly: true });
    const check = testDb.prepare('PRAGMA integrity_check;').get() as { integrity_check: string } | undefined;
    const fkRows = testDb.prepare('PRAGMA foreign_key_check;').all() as Array<unknown>;
    const tableRow = testDb.prepare("SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type='table'").get() as { cnt: number };
    const projRow = testDb.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt: number };
    checkOk = check?.integrity_check === 'ok';
    foreignKeyViolations = fkRows.length;
    tableCount = Number(tableRow?.cnt ?? 0);
    projectCount = Number(projRow?.cnt ?? 0);
  } catch {
    checkOk = false;
  } finally {
    if (testDb) {
      try {
        testDb.close();
      } catch {
        // ignore close errors on corrupt archive
      }
    }
  }
  return {
    valid: checkOk && foreignKeyViolations === 0 && manifestValid && missingOrCorruptFiles.length === 0,
    tableCount,
    projectCount,
    foreignKeyViolations,
    sha256,
    uploadedFilesChecked,
    missingOrCorruptFiles,
  };
}

/**
 * Performs a non-destructive dry-run restore test into an isolated temporary file
 * to prove that a backup archive can be opened, passes integrity & FK checks,
 * and exposes valid row counts for core ERP tables without touching live data.
 */
export function testRestoreToTemp(fileName: string): {
  restorable: boolean;
  testedAt: string;
  fileName: string;
  integrityOk: boolean;
  foreignKeyViolations: number;
  tableCount: number;
  rowCounts: Record<string, number>;
  uploadedFilesVerified: number;
  missingOrCorruptFiles: string[];
} {
  const { safeName, dbPath: targetPath } = getBackupPaths(fileName);
  if (!targetPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(targetPath)) {
    throw new Error('Sauvegarde introuvable');
  }
  const verify = verifyBackupIntegrity(safeName);
  const tempPath = path.join(BACKUP_DIR, `.verify_restore_${crypto.randomUUID().slice(0, 8)}.sqlite`);
  const rowCounts: Record<string, number> = {};
  let integrityOk = false;
  let foreignKeyViolations = verify.foreignKeyViolations;
  let tableCount = 0;

  try {
    fs.copyFileSync(targetPath, tempPath);
    const scratch = new DatabaseSync(tempPath, { enableForeignKeyConstraints: true });
    try {
      const check = scratch.prepare('PRAGMA integrity_check;').get() as { integrity_check: string } | undefined;
      integrityOk = check?.integrity_check === 'ok';
      const fk = scratch.prepare('PRAGMA foreign_key_check;').all() as Array<unknown>;
      foreignKeyViolations = fk.length;
      const tRow = scratch.prepare("SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type='table'").get() as { cnt: number };
      tableCount = Number(tRow?.cnt ?? 0);
      for (const tbl of ['companies', 'users', 'partners', 'projects', 'invoices', 'expenses', 'stock_products', 'employees', 'journal_entries']) {
        try {
          const r = scratch.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get() as { cnt: number };
          rowCounts[tbl] = Number(r?.cnt ?? 0);
        } catch {
          rowCounts[tbl] = -1;
        }
      }
    } finally {
      scratch.close();
    }
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(tempPath + suffix)) fs.unlinkSync(tempPath + suffix);
      }
    } catch {
      // ignore temp cleanup issues
    }
  }

  return {
    restorable: integrityOk && foreignKeyViolations === 0 && verify.valid,
    testedAt: new Date().toISOString(),
    fileName: safeName,
    integrityOk,
    foreignKeyViolations,
    tableCount,
    rowCounts,
    uploadedFilesVerified: verify.uploadedFilesChecked,
    missingOrCorruptFiles: verify.missingOrCorruptFiles,
  };
}

export async function restoreFromBackup(
  fileName: string
): Promise<{ restoredFrom: string; tableCount: number; restoredFiles: number; safetyBackup: string }> {
  const { safeName, dbPath: targetPath, manifestPath, filesDirPath } = getBackupPaths(fileName);
  if (!targetPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(targetPath)) {
    throw new Error('Sauvegarde introuvable');
  }
  const check = verifyBackupIntegrity(safeName);
  if (!check.valid) {
    const extra = check.missingOrCorruptFiles.length > 0 ? ` (${check.missingOrCorruptFiles.length} fichier(s) manquant(s) ou altéré(s))` : '';
    throw new Error(`Contrôle d’intégrité de la sauvegarde échoué${extra}`);
  }

  // Always take a safety snapshot BEFORE overwriting live data
  const safety = await createDatabaseBackup('pre_restore');

  closeAndResetDbForRestore();
  fs.copyFileSync(targetPath, DB_PATH);
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = DB_PATH + suffix;
    if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
  }

  // Restore mirrored uploaded documents if present in manifest
  let restoredFiles = 0;
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    for (const f of manifest.uploadedFiles || []) {
      const src = path.resolve(filesDirPath, path.basename(f.name));
      const dst = path.resolve(UPLOAD_DIR, path.basename(f.name));
      if (src.startsWith(filesDirPath + path.sep) && dst.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(src)) {
        fs.copyFileSync(src, dst);
        restoredFiles += 1;
      }
    }
  }

  const reopened = getDb();
  // Ensure the pre_restore safety snapshot (and the restored archive itself) are registered in the reopened DB
  reopened.prepare(
    'INSERT OR IGNORE INTO backup_records (file_name, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?)'
  ).run(safety.fileName, safety.sizeBytes, safety.sha256, safety.createdAt);
  reopened.prepare(
    'INSERT OR IGNORE INTO backup_records (file_name, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?)'
  ).run(safeName, fs.statSync(targetPath).size, check.sha256, new Date().toISOString());
  const tableRow = reopened.prepare("SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type='table'").get() as { cnt: number };
  return {
    restoredFrom: safeName,
    tableCount: Number(tableRow?.cnt ?? 0),
    restoredFiles,
    safetyBackup: safety.fileName,
  };
}

export function deleteBackup(fileName: string): { deleted: boolean; fileName: string } {
  const { safeName, dbPath, manifestPath, filesDirPath } = getBackupPaths(fileName);
  if (!dbPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(dbPath)) {
    throw new Error('Sauvegarde introuvable');
  }
  const db = getDb();
  const count = Number((db.prepare('SELECT COUNT(*) AS cnt FROM backup_records').get() as { cnt: number }).cnt);
  if (count <= 1) {
    throw new Error('Impossible de supprimer la dernière sauvegarde disponible.');
  }
  try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
  if (fs.existsSync(manifestPath)) {
    try { fs.unlinkSync(manifestPath); } catch { /* ignore */ }
  }
  if (fs.existsSync(filesDirPath)) {
    try { fs.rmSync(filesDirPath, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  db.prepare('DELETE FROM backup_records WHERE file_name = ?').run(safeName);
  return { deleted: true, fileName: safeName };
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS company_settings (
      id TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      legal_form TEXT NOT NULL,
      tax_id TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'DZD',
      default_tva_bps INTEGER NOT NULL DEFAULT 0,
      default_language TEXT NOT NULL DEFAULT 'fr',
      offline_note_drafts INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL,
      title TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      avatar_initials TEXT NOT NULL,
      password_salt TEXT,
      password_hash TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      device_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_active_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY,
      activity_key TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color_hex TEXT NOT NULL DEFAULT '#38BDF8',
      icon_tag TEXT NOT NULL DEFAULT 'Layers',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_archived INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS partners (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('CUSTOMER','SUPPLIER')),
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      sector TEXT NOT NULL DEFAULT '',
      contact_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      tax_id TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      reference TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      site_address TEXT NOT NULL,
      substrate TEXT NOT NULL DEFAULT 'Béton',
      surface_m2 REAL NOT NULL DEFAULT 0,
      manager_id TEXT NOT NULL,
      status TEXT NOT NULL,
      progress_percent INTEGER NOT NULL DEFAULT 0,
      budget_minor INTEGER NOT NULL DEFAULT 0,
      actual_cost_minor INTEGER NOT NULL DEFAULT 0,
      revenue_minor INTEGER NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      cover_image TEXT,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES partners(id),
      FOREIGN KEY (manager_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS project_activities (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      activity_id TEXT NOT NULL,
      sequence_order INTEGER NOT NULL,
      allocation_percent REAL NOT NULL,
      surface_m2 REAL NOT NULL DEFAULT 0,
      estimated_cost_minor INTEGER NOT NULL DEFAULT 0,
      actual_cost_minor INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING',
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (activity_id) REFERENCES activities(id)
    );

    CREATE TABLE IF NOT EXISTS project_phases (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      activity_id TEXT,
      title TEXT NOT NULL,
      sequence_order INTEGER NOT NULL,
      start_date TEXT,
      end_date TEXT,
      progress_percent INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'TODO',
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS work_logs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      log_date TEXT NOT NULL,
      summary TEXT NOT NULL,
      hours_worked REAL NOT NULL DEFAULT 0,
      photo_url TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inspections (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      category TEXT NOT NULL,
      label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      notes TEXT NOT NULL DEFAULT '',
      inspector_name TEXT NOT NULL DEFAULT '',
      checked_at TEXT,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bank_accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('BANK','CASH')),
      iban TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'DZD',
      balance_minor INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('QUOTE','INVOICE')),
      number TEXT UNIQUE NOT NULL,
      customer_id TEXT NOT NULL,
      project_id TEXT,
      status TEXT NOT NULL,
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'DZD',
      total_ht_minor INTEGER NOT NULL DEFAULT 0,
      total_tva_minor INTEGER NOT NULL DEFAULT 0,
      total_ttc_minor INTEGER NOT NULL DEFAULT 0,
      paid_minor INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES partners(id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS invoice_lines (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      description TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit TEXT NOT NULL,
      unit_price_minor INTEGER NOT NULL,
      tva_rate_bps INTEGER NOT NULL,
      line_ht_minor INTEGER NOT NULL,
      line_tva_minor INTEGER NOT NULL,
      line_ttc_minor INTEGER NOT NULL,
      FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL,
      payment_date TEXT NOT NULL,
      method TEXT NOT NULL,
      account_id TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES bank_accounts(id)
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      reference TEXT UNIQUE NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      project_id TEXT,
      supplier_id TEXT,
      amount_ht_minor INTEGER NOT NULL,
      tva_rate_bps INTEGER NOT NULL DEFAULT 0,
      amount_tva_minor INTEGER NOT NULL,
      amount_ttc_minor INTEGER NOT NULL,
      expense_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_products (
      id TEXT PRIMARY KEY,
      sku TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL,
      warehouse TEXT NOT NULL,
      available_qty REAL NOT NULL DEFAULT 0,
      reserved_qty REAL NOT NULL DEFAULT 0,
      min_qty REAL NOT NULL DEFAULT 0,
      unit_cost_minor INTEGER NOT NULL DEFAULT 0,
      consumption_per_m2 REAL NOT NULL DEFAULT 0,
      coats_default INTEGER NOT NULL DEFAULT 1,
      supplier_id TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('IN','OUT','RESERVE','ADJUST')),
      quantity REAL NOT NULL,
      project_id TEXT,
      reason TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES stock_products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      number TEXT UNIQUE NOT NULL,
      supplier_id TEXT NOT NULL,
      project_id TEXT,
      status TEXT NOT NULL,
      total_ht_minor INTEGER NOT NULL DEFAULT 0,
      total_tva_minor INTEGER NOT NULL DEFAULT 0,
      total_ttc_minor INTEGER NOT NULL DEFAULT 0,
      order_date TEXT NOT NULL,
      expected_date TEXT NOT NULL,
      items_summary TEXT NOT NULL,
      items_json TEXT NOT NULL DEFAULT '[]',
      FOREIGN KEY (supplier_id) REFERENCES partners(id)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      project_id TEXT,
      assignee_id TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'MEDIUM',
      status TEXT NOT NULL DEFAULT 'TODO',
      due_date TEXT NOT NULL,
      blocker_reason TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
      FOREIGN KEY (assignee_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS task_comments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      project_id TEXT,
      participants TEXT NOT NULL DEFAULT '',
      reminder_minutes INTEGER NOT NULL DEFAULT 30,
      created_by TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      employee_code TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      role_title TEXT NOT NULL,
      department TEXT NOT NULL,
      contract_type TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      hire_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      skills TEXT NOT NULL DEFAULT '',
      assigned_project TEXT,
      attendance_rate INTEGER NOT NULL DEFAULT 96
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      leave_type TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      reason TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('VEHICLE','EQUIPMENT')),
      category TEXT NOT NULL,
      condition_state TEXT NOT NULL,
      assigned_to TEXT NOT NULL DEFAULT '',
      usage_hours_or_km REAL NOT NULL DEFAULT 0,
      usage_unit TEXT NOT NULL,
      next_maintenance_date TEXT NOT NULL,
      insurance_expiry TEXT,
      total_cost_minor INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS maintenance_records (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      service_date TEXT NOT NULL,
      kind TEXT NOT NULL,
      description TEXT NOT NULL,
      cost_minor INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      file_name TEXT NOT NULL,
      stored_path TEXT,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      linked_type TEXT NOT NULL,
      linked_id TEXT,
      linked_label TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      uploaded_by TEXT NOT NULL,
      access_level TEXT NOT NULL DEFAULT 'COMPANY',
      is_archived INTEGER NOT NULL DEFAULT 0,
      is_trashed INTEGER NOT NULL DEFAULT 0,
      preview_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      reference TEXT UNIQUE NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      context TEXT NOT NULL,
      amount_minor INTEGER NOT NULL DEFAULT 0,
      requested_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      decision_by TEXT,
      decision_reason TEXT,
      decision_at TEXT,
      linked_type TEXT NOT NULL DEFAULT '',
      linked_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      dedupe_key TEXT UNIQUE NOT NULL,
      recipient_role TEXT NOT NULL DEFAULT 'ALL',
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'MEDIUM',
      is_read INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      sensitive INTEGER NOT NULL DEFAULT 0,
      linked_module TEXT NOT NULL,
      linked_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK (visibility IN ('PRIVATE','SHARED')),
      linked_type TEXT NOT NULL DEFAULT 'NONE',
      linked_id TEXT,
      linked_label TEXT,
      image_url TEXT,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_operations (
      idempotency_key TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      method TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backup_records (
      file_name TEXT PRIMARY KEY,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

function runMigrations(db: DatabaseSync): void {
  // Account requests are additive and never create users before an administrator approves.
  db.exec(`
    CREATE TABLE IF NOT EXISTS account_requests (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'default',
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      password_salt TEXT,
      password_hash TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by TEXT,
      decision_note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_account_requests_company_status
      ON account_requests(company_id, status, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_account_requests_pending_email
      ON account_requests(company_id, email) WHERE status = 'PENDING';
  `);
  // Safe additive column upgrades — preserves 100% of existing data
  ensureColumn(db, 'users', 'username', 'TEXT');
  ensureColumn(db, 'account_requests', 'username', 'TEXT');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
      ON users(LOWER(username)) WHERE username IS NOT NULL AND username != '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_account_requests_pending_username
      ON account_requests(company_id, LOWER(username)) WHERE status = 'PENDING' AND username IS NOT NULL AND username != '';
  `);
  ensureColumn(db, 'company_settings', 'auto_backup_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'company_settings', 'auto_backup_interval_hours', 'INTEGER NOT NULL DEFAULT 24');
  ensureColumn(db, 'assets', 'registration_number', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'assets', 'technical_inspection_date', 'TEXT');
  ensureColumn(db, 'employees', 'contract_end_date', 'TEXT');
  ensureColumn(db, 'documents', 'expires_at', 'TEXT');
  ensureColumn(db, 'documents', 'description', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'documents', 'tags', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'documents', 'updated_at', 'TEXT');
  ensureColumn(db, 'stock_movements', 'unit_cost_minor', 'INTEGER');
  ensureColumn(db, 'notifications', 'category', "TEXT NOT NULL DEFAULT 'GENERAL'");
  ensureColumn(db, 'notifications', 'rule_key', 'TEXT');
  ensureColumn(db, 'notifications', 'event_key', 'TEXT');
  ensureColumn(db, 'notifications', 'interval_days', 'INTEGER');
  ensureColumn(db, 'notifications', 'due_date', 'TEXT');
  ensureColumn(db, 'notifications', 'snoozed_until', 'TEXT');
  ensureColumn(db, 'notifications', 'completed_at', 'TEXT');
  ensureColumn(db, 'employees', 'version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'employees', 'updated_at', 'TEXT');
  ensureColumn(db, 'employees', 'client_record_id', 'TEXT');
  ensureColumn(db, 'tasks', 'version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'projects', 'version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'calendar_events', 'version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'calendar_events', 'updated_at', 'TEXT');
  ensureColumn(db, 'notes', 'version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'sync_operations', 'device_id', 'TEXT');
  ensureColumn(db, 'sync_operations', 'operation_version', 'INTEGER NOT NULL DEFAULT 1');

  db.exec(`
    CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      reference TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('CLIENT_CONTRACT','SUPPLIER_CONTRACT','INSURANCE','MAINTENANCE_AGREEMENT','LEASE','SUBCONTRACT','OTHER')),
      partner_id TEXT,
      project_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('DRAFT','ACTIVE','EXPIRED','TERMINATED','RENEWED')) DEFAULT 'ACTIVE',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      renewal_notice_days INTEGER NOT NULL DEFAULT 30,
      auto_renew INTEGER NOT NULL DEFAULT 0,
      value_minor INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (partner_id) REFERENCES partners(id) ON DELETE SET NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      file_name TEXT NOT NULL,
      stored_path TEXT,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      uploaded_by TEXT NOT NULL,
      change_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notification_rules (
      rule_key TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      days_ahead INTEGER NOT NULL DEFAULT 30,
      priority TEXT NOT NULL DEFAULT 'HIGH',
      enabled INTEGER NOT NULL DEFAULT 1,
      repeat_interval_hours INTEGER NOT NULL DEFAULT 24,
      last_run_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY,
      dashboard_widgets_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_notification_preferences (
      user_id TEXT PRIMARY KEY,
      desktop_enabled INTEGER NOT NULL DEFAULT 1,
      mobile_enabled INTEGER NOT NULL DEFAULT 1,
      min_priority TEXT NOT NULL DEFAULT 'LOW',
      quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
      quiet_start_hour INTEGER NOT NULL DEFAULT 22,
      quiet_end_hour INTEGER NOT NULL DEFAULT 7,
      categories_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notification_deliveries (
      id TEXT PRIMARY KEY,
      notification_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      channel TEXT NOT NULL CHECK (channel IN ('IN_APP','WINDOWS_DESKTOP','ANDROID_PUSH')),
      status TEXT NOT NULL CHECK (status IN ('DELIVERED','SKIPPED','PERMISSION_DENIED','ERROR')),
      detail TEXT NOT NULL DEFAULT '',
      attempted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS monitor_runs (
      id TEXT PRIMARY KEY,
      trigger_source TEXT NOT NULL CHECK (trigger_source IN ('boot','interval','manual','catchup')),
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      scanned_count INTEGER NOT NULL DEFAULT 0,
      inserted_count INTEGER NOT NULL DEFAULT 0,
      skipped_duplicates INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      gap_minutes INTEGER
    );

    CREATE TABLE IF NOT EXISTS sync_conflicts (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      record_label TEXT NOT NULL,
      user_id TEXT NOT NULL,
      device_id TEXT,
      idempotency_key TEXT,
      base_json TEXT,
      local_json TEXT NOT NULL,
      server_json TEXT NOT NULL,
      conflicting_fields_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL CHECK (status IN ('OPEN','RESOLVED_LOCAL','RESOLVED_SERVER','RESOLVED_MERGED')) DEFAULT 'OPEN',
      resolution_note TEXT,
      resolved_by TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    -- Targeted secondary indexes (additive, idempotent; avoids redundant PK/UNIQUE indexes)
    CREATE INDEX IF NOT EXISTS idx_sessions_user_last_active ON sessions(user_id, last_active_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
    CREATE INDEX IF NOT EXISTS idx_projects_manager_id ON projects(manager_id);
    CREATE INDEX IF NOT EXISTS idx_project_phases_project_seq ON project_phases(project_id, sequence_order);
    CREATE INDEX IF NOT EXISTS idx_work_logs_project_id ON work_logs(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status_due ON tasks(assignee_id, status, due_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_project_id ON invoices(project_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_status_due ON invoices(status, due_date);
    CREATE INDEX IF NOT EXISTS idx_payments_invoice_id ON payments(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_product_created ON stock_movements(product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_documents_trashed_access ON documents(is_trashed, access_level);
    CREATE INDEX IF NOT EXISTS idx_documents_linked ON documents(linked_type, linked_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_read_created ON notifications(is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_category ON notifications(category, is_archived, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notification_deliveries_attempted ON notification_deliveries(attempted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_monitor_runs_finished ON monitor_runs(finished_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_events_created_at ON audit_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_events_entity ON audit_events(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status_created ON sync_conflicts(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_employees_client_record_id ON employees(client_record_id);
  `);

  ensureColumn(db, 'notification_rules', 'intervals_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'notification_rules', 'overdue_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'notification_rules', 'category', "TEXT NOT NULL DEFAULT 'DEADLINE'");
  ensureColumn(db, 'user_notification_preferences', 'sound_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'user_notification_preferences', 'repeat_overdue_enabled', 'INTEGER NOT NULL DEFAULT 1');

  // --- Phase 1: Audit trail enrichment & Algerian fiscal profile (strictly additive) ---
  ensureColumn(db, 'audit_events', 'company_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn(db, 'audit_events', 'session_id', 'TEXT');
  ensureColumn(db, 'audit_events', 'prev_value_json', 'TEXT');
  ensureColumn(db, 'audit_events', 'new_value_json', 'TEXT');
  ensureColumn(db, 'company_settings', 'tax_regime', "TEXT NOT NULL DEFAULT 'REEL_TVA'");
  ensureColumn(db, 'company_settings', 'rc_number', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'company_settings', 'nif', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'company_settings', 'nis', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'company_settings', 'ai_number', "TEXT NOT NULL DEFAULT ''");

  // --- Phase 3: Double-entry general accounting foundation (Algerian SCF) ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounting_accounts (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      account_class INTEGER NOT NULL CHECK (account_class BETWEEN 1 AND 7),
      type TEXT NOT NULL CHECK (type IN ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),
      company_id TEXT NOT NULL DEFAULT 'default',
      is_system INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounting_periods (
      code TEXT PRIMARY KEY,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('OPEN','CLOSED')) DEFAULT 'OPEN',
      company_id TEXT NOT NULL DEFAULT 'default',
      closed_at TEXT,
      closed_by TEXT
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id TEXT PRIMARY KEY,
      entry_number TEXT UNIQUE NOT NULL,
      entry_date TEXT NOT NULL,
      period_code TEXT NOT NULL,
      journal_code TEXT NOT NULL CHECK (journal_code IN ('VE','AC','BQ','CA','OD')),
      reference TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('DRAFT','POSTED','REVERSED')) DEFAULT 'POSTED',
      source_type TEXT,
      source_id TEXT,
      reversed_by_entry_id TEXT,
      reverses_entry_id TEXT,
      total_debit_minor INTEGER NOT NULL CHECK (total_debit_minor >= 0),
      total_credit_minor INTEGER NOT NULL CHECK (total_credit_minor >= 0),
      company_id TEXT NOT NULL DEFAULT 'default',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL,
      account_code TEXT NOT NULL,
      label TEXT NOT NULL,
      debit_minor INTEGER NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
      credit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
      cost_center TEXT,
      project_id TEXT,
      partner_id TEXT,
      FOREIGN KEY (entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE,
      FOREIGN KEY (account_code) REFERENCES accounting_accounts(code)
    );

    -- Phase 4: Centralized, versioned Algerian tax & fiscal engine
    CREATE TABLE IF NOT EXISTS tax_rules (
      id TEXT PRIMARY KEY,
      rule_key TEXT NOT NULL,
      name TEXT NOT NULL,
      tax_type TEXT NOT NULL,
      rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps BETWEEN 0 AND 10000),
      calculation_method TEXT NOT NULL,
      eligible_regime TEXT NOT NULL DEFAULT 'ALL',
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      legal_reference TEXT NOT NULL DEFAULT '',
      validation_status TEXT NOT NULL CHECK (validation_status IN ('REQUIRES_PROFESSIONAL_VALIDATION','VALIDATED','DEPRECATED')) DEFAULT 'REQUIRES_PROFESSIONAL_VALIDATION',
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      company_id TEXT NOT NULL DEFAULT 'default',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tax_declarations (
      id TEXT PRIMARY KEY,
      period_key TEXT NOT NULL,
      declaration_type TEXT NOT NULL CHECK (declaration_type IN ('G50','IBS','IRG','IFU','CNAS','OTHER')),
      status TEXT NOT NULL CHECK (status IN ('ESTIMATED','PREPARED','REVIEWED','SUBMITTED','PAID')) DEFAULT 'PREPARED',
      taxable_base_minor INTEGER NOT NULL DEFAULT 0,
      collected_minor INTEGER NOT NULL DEFAULT 0,
      deductible_minor INTEGER NOT NULL DEFAULT 0,
      prior_credit_minor INTEGER NOT NULL DEFAULT 0,
      net_due_minor INTEGER NOT NULL DEFAULT 0,
      credit_carry_forward_minor INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      company_id TEXT NOT NULL DEFAULT 'default',
      prepared_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_journal_entries_period_date ON journal_entries(period_code, entry_date DESC);
    CREATE INDEX IF NOT EXISTS idx_journal_entries_source ON journal_entries(source_type, source_id);
    CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
    CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_code);
    CREATE INDEX IF NOT EXISTS idx_tax_rules_key_effective ON tax_rules(rule_key, effective_from DESC);
    CREATE INDEX IF NOT EXISTS idx_tax_declarations_period ON tax_declarations(declaration_type, period_key DESC);

    -- Phase 10: Multi-company isolation foundation (strictly additive)
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      tax_regime TEXT NOT NULL DEFAULT 'REEL_TVA',
      rc_number TEXT NOT NULL DEFAULT '',
      nif TEXT NOT NULL DEFAULT '',
      nis TEXT NOT NULL DEFAULT '',
      ai_number TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'DZD',
      default_tva_bps INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_memberships (
      user_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, company_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_company_memberships_company ON company_memberships(company_id);
  `);

  const multiCompanyTables = [
    'sessions',
    'projects',
    'partners',
    'invoices',
    'expenses',
    'payments',
    'bank_accounts',
    'stock_products',
    'employees',
    'documents',
    'contracts',
    'tasks',
    'notes',
    'notifications',
    'calendar_events',
    'sync_conflicts',
  ];
  for (const tbl of multiCompanyTables) {
    ensureColumn(db, tbl, 'company_id', "TEXT NOT NULL DEFAULT 'default'");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_invoices_company ON invoices(company_id, issue_date DESC);
    CREATE INDEX IF NOT EXISTS idx_expenses_company ON expenses(company_id, expense_date DESC);
    CREATE INDEX IF NOT EXISTS idx_journal_entries_company ON journal_entries(company_id, period_code, entry_date DESC);
    CREATE INDEX IF NOT EXISTS idx_tax_declarations_company ON tax_declarations(company_id, period_key DESC);
    CREATE INDEX IF NOT EXISTS idx_projects_company ON projects(company_id);
    CREATE INDEX IF NOT EXISTS idx_audit_events_company ON audit_events(company_id, created_at DESC);

    -- v1.3.0 Integrated ERP: supplier payables, warehouse transfers, attendance & payroll (strictly additive)
    CREATE TABLE IF NOT EXISTS supplier_payments (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'default',
      supplier_id TEXT NOT NULL,
      expense_id TEXT,
      purchase_order_id TEXT,
      account_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      payment_date TEXT NOT NULL,
      method TEXT NOT NULL CHECK (method IN ('BANK_TRANSFER','CHECK','CASH','CARD')),
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (supplier_id) REFERENCES partners(id),
      FOREIGN KEY (account_id) REFERENCES bank_accounts(id)
    );

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'default',
      product_id TEXT NOT NULL,
      from_warehouse TEXT NOT NULL,
      to_warehouse TEXT NOT NULL,
      quantity REAL NOT NULL CHECK (quantity > 0),
      reason TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES stock_products(id) ON DELETE CASCADE
    );

    -- Per-warehouse balances are additive; legacy aggregate stock is copied once.
    CREATE TABLE IF NOT EXISTS stock_warehouse_balances (
      company_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      warehouse TEXT NOT NULL,
      available_qty REAL NOT NULL DEFAULT 0,
      reserved_qty REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (company_id, product_id, warehouse),
      FOREIGN KEY (product_id) REFERENCES stock_products(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_stock_warehouse_balances_product
      ON stock_warehouse_balances(company_id, product_id, warehouse);

    CREATE TABLE IF NOT EXISTS employee_attendance (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'default',
      employee_id TEXT NOT NULL,
      work_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PRESENT','ABSENT','LATE','LEAVE')),
      hours_worked REAL NOT NULL DEFAULT 8 CHECK (hours_worked >= 0),
      overtime_hours REAL NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
      project_id TEXT,
      notes TEXT NOT NULL DEFAULT '',
      recorded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payroll_runs (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'default',
      period_key TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('DRAFT','VALIDATED','PARTIAL','PAID')) DEFAULT 'DRAFT',
      total_gross_minor INTEGER NOT NULL DEFAULT 0,
      total_deductions_minor INTEGER NOT NULL DEFAULT 0,
      total_net_minor INTEGER NOT NULL DEFAULT 0,
      total_paid_minor INTEGER NOT NULL DEFAULT 0,
      validation_status TEXT NOT NULL DEFAULT 'REQUIRES_PROFESSIONAL_VALIDATION',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payroll_items (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      company_id TEXT NOT NULL DEFAULT 'default',
      employee_id TEXT NOT NULL,
      base_salary_minor INTEGER NOT NULL DEFAULT 0 CHECK (base_salary_minor >= 0),
      overtime_hours REAL NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
      overtime_minor INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minor >= 0),
      bonus_minor INTEGER NOT NULL DEFAULT 0 CHECK (bonus_minor >= 0),
      advance_minor INTEGER NOT NULL DEFAULT 0 CHECK (advance_minor >= 0),
      deduction_minor INTEGER NOT NULL DEFAULT 0 CHECK (deduction_minor >= 0),
      social_estimate_minor INTEGER NOT NULL DEFAULT 0 CHECK (social_estimate_minor >= 0),
      gross_minor INTEGER NOT NULL DEFAULT 0,
      total_deductions_minor INTEGER NOT NULL DEFAULT 0,
      net_payable_minor INTEGER NOT NULL DEFAULT 0,
      paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
      status TEXT NOT NULL CHECK (status IN ('UNPAID','PARTIAL','PAID')) DEFAULT 'UNPAID',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES payroll_runs(id) ON DELETE CASCADE,
      FOREIGN KEY (employee_id) REFERENCES employees(id)
    );

    CREATE TABLE IF NOT EXISTS payroll_payments (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      company_id TEXT NOT NULL DEFAULT 'default',
      employee_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      payment_date TEXT NOT NULL,
      method TEXT NOT NULL CHECK (method IN ('BANK_TRANSFER','CHECK','CASH','CARD')),
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      expense_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (item_id) REFERENCES payroll_items(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES bank_accounts(id)
    );

    CREATE INDEX IF NOT EXISTS idx_supplier_payments_company ON supplier_payments(company_id, payment_date DESC);
    CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_stock_transfers_company ON stock_transfers(company_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON employee_attendance(employee_id, work_date DESC);
    CREATE INDEX IF NOT EXISTS idx_payroll_runs_company ON payroll_runs(company_id, period_key DESC);
    CREATE INDEX IF NOT EXISTS idx_payroll_items_run ON payroll_items(run_id);
    CREATE INDEX IF NOT EXISTS idx_payroll_payments_item ON payroll_payments(item_id);

    -- Bank / cash reconciliation snapshots & matched movement flags (strictly additive)
    CREATE TABLE IF NOT EXISTS bank_reconciliations (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'default',
      account_id TEXT NOT NULL,
      statement_date TEXT NOT NULL,
      statement_balance_minor INTEGER NOT NULL,
      book_balance_minor INTEGER NOT NULL,
      difference_minor INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('BALANCED','DIFFERENCE')) DEFAULT 'BALANCED',
      notes TEXT NOT NULL DEFAULT '',
      reconciled_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES bank_accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bank_reconciled_entries (
      company_id TEXT NOT NULL DEFAULT 'default',
      source_type TEXT NOT NULL CHECK (source_type IN ('PAYMENT','SUPPLIER_PAYMENT','PAYROLL_PAYMENT')),
      source_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      reconciliation_id TEXT,
      reconciled_by TEXT NOT NULL,
      reconciled_at TEXT NOT NULL,
      PRIMARY KEY (company_id, source_type, source_id),
      FOREIGN KEY (account_id) REFERENCES bank_accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_bank_reconciliations_company_acc ON bank_reconciliations(company_id, account_id, statement_date DESC);
  `);

  // One-time-compatible backfill: INSERT OR IGNORE preserves all existing balances.
  db.prepare(
    `INSERT OR IGNORE INTO stock_warehouse_balances
       (company_id, product_id, warehouse, available_qty, reserved_qty, updated_at)
     SELECT COALESCE(sp.company_id, 'default'), sp.id, sp.warehouse, sp.available_qty, sp.reserved_qty, ?
     FROM stock_products sp
     WHERE NOT EXISTS (
       SELECT 1 FROM stock_warehouse_balances b
       WHERE b.company_id = COALESCE(sp.company_id, 'default') AND b.product_id = sp.id
     )`
  ).run(new Date().toISOString());

  // Strictly additive integration columns on existing tables
  ensureColumn(db, 'purchase_orders', 'company_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn(db, 'purchase_orders', 'paid_minor', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'purchase_orders', 'expense_id', 'TEXT');
  ensureColumn(db, 'expenses', 'paid_minor', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'stock_movements', 'company_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn(db, 'stock_movements', 'to_warehouse', 'TEXT');
  ensureColumn(db, 'stock_movements', 'warehouse', 'TEXT');
  ensureColumn(db, 'stock_movements', 'supplier_id', 'TEXT');
  ensureColumn(db, 'stock_movements', 'purchase_order_id', 'TEXT');
  ensureColumn(db, 'employees', 'base_salary_minor', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'employees', 'hourly_rate_minor', 'INTEGER NOT NULL DEFAULT 0');

  // Prompt 4: Commercial Multi-Company Edition (strictly additive — zero destructive restructuring)
  const extraCompanyScopeTables = ['activities', 'approvals', 'assets', 'maintenance_records', 'leave_requests'];
  for (const tbl of extraCompanyScopeTables) {
    ensureColumn(db, tbl, 'company_id', "TEXT NOT NULL DEFAULT 'default'");
  }

  ensureColumn(db, 'companies', 'legal_form', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'companies', 'address', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'companies', 'phone', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'companies', 'email', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'companies', 'website', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'companies', 'logo_data_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'companies', 'invoice_prefix', "TEXT NOT NULL DEFAULT 'FAC'");
  ensureColumn(db, 'companies', 'quote_prefix', "TEXT NOT NULL DEFAULT 'DEV'");
  ensureColumn(db, 'companies', 'invoice_footer', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'companies', 'enabled_modules_json', "TEXT NOT NULL DEFAULT '[\"dashboard\",\"projects\",\"crm\",\"finance\",\"stock\",\"planning\",\"hr\",\"assets\",\"documents\",\"contracts\",\"reports\",\"admin\"]'");
  ensureColumn(db, 'companies', 'default_language', "TEXT NOT NULL DEFAULT 'fr'");
  ensureColumn(db, 'companies', 'auto_backup_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'companies', 'auto_backup_interval_hours', 'INTEGER NOT NULL DEFAULT 24');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_contracts_company ON contracts(company_id, end_date ASC);
    CREATE INDEX IF NOT EXISTS idx_documents_company ON documents(company_id, is_trashed);
    CREATE INDEX IF NOT EXISTS idx_assets_company ON assets(company_id);
    CREATE INDEX IF NOT EXISTS idx_approvals_company ON approvals(company_id, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_company ON tasks(company_id, due_date ASC);
    CREATE INDEX IF NOT EXISTS idx_partners_company ON partners(company_id, kind);
    CREATE INDEX IF NOT EXISTS idx_stock_products_company ON stock_products(company_id);

    -- Commercial licensing (asymmetric Ed25519 signature verified server-side only; zero private keys stored)
    CREATE TABLE IF NOT EXISTS company_licenses (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      license_key_id TEXT NOT NULL,
      plan_code TEXT NOT NULL DEFAULT 'STANDARD',
      payload_json TEXT NOT NULL,
      signature_b64 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      max_devices INTEGER NOT NULL DEFAULT 5 CHECK (max_devices >= 1),
      grace_days INTEGER NOT NULL DEFAULT 14 CHECK (grace_days >= 0),
      issued_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_verified_at TEXT NOT NULL,
      activated_by TEXT NOT NULL,
      activated_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_company_licenses_company ON company_licenses(company_id, activated_at DESC);

    CREATE TABLE IF NOT EXISTS license_devices (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      license_id TEXT NOT NULL,
      device_fingerprint TEXT NOT NULL,
      device_name TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'WEB',
      status TEXT NOT NULL CHECK (status IN ('ACTIVE','REPLACED','REVOKED')) DEFAULT 'ACTIVE',
      activated_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      replaced_by_device_id TEXT,
      replaced_at TEXT,
      replaced_reason TEXT,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      FOREIGN KEY (license_id) REFERENCES company_licenses(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_license_devices_lookup ON license_devices(company_id, license_id, status);

    CREATE TABLE IF NOT EXISTS commercial_orders (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      company_name TEXT NOT NULL,
      plan_code TEXT NOT NULL,
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('MONTHLY','ANNUAL')) DEFAULT 'ANNUAL',
      currency TEXT NOT NULL DEFAULT 'DZD',
      amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
      requested_devices INTEGER NOT NULL DEFAULT 5 CHECK (requested_devices >= 1),
      requested_users INTEGER NOT NULL DEFAULT 12 CHECK (requested_users >= 1),
      contact_name TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      contact_phone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('REQUESTED','QUOTED','FULFILLED','CANCELLED')) DEFAULT 'REQUESTED',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_commercial_orders_company ON commercial_orders(company_id, created_at DESC);
  `);

  // Phase 1 Hardening: upgrade legacy single-column UNIQUE / PK constraints to composite per-company constraints
  migrateGlobalUniqueConstraintsToCompanyScoped(db);
}

/**
 * Explicit classification of every uniqueness constraint in REVÊTEMENT's database.
 */
export const UNIQUE_CONSTRAINT_CLASSIFICATION = {
  global: [
    'users.email (unified cross-company/cross-platform sign-in)',
    'users.username (partial unique index, case-insensitive unified sign-in)',
    'sessions.token_hash (cryptographic bearer session token)',
    'sync_operations.idempotency_key (global client retry key)',
    'backup_records.file_name (physical snapshot archive on disk)',
    'accounting_accounts.code (shared system SCF reference; future per-company sub-account extension planned)',
  ],
  perCompany: [
    'activities(company_id, activity_key)',
    'partners(company_id, code)',
    'projects(company_id, reference)',
    'invoices(company_id, number)',
    'expenses(company_id, reference)',
    'stock_products(company_id, sku)',
    'purchase_orders(company_id, number)',
    'employees(company_id, employee_code)',
    'assets(company_id, code)',
    'contracts(company_id, reference)',
    'approvals(company_id, reference)',
    'journal_entries(company_id, entry_number)',
    'notifications(company_id, dedupe_key)',
    'accounting_periods(company_id, code) [PRIMARY KEY]',
    'company_memberships(user_id, company_id) [PRIMARY KEY]',
    'bank_reconciled_entries(company_id, source_type, source_id) [PRIMARY KEY]',
  ],
  perBranchOrWarehouse: [
    'stock_warehouse_balances(company_id, product_id, warehouse) [PRIMARY KEY]',
  ],
  perUser: [
    'user_preferences.user_id [PRIMARY KEY]',
    'user_notification_preferences.user_id [PRIMARY KEY]',
  ],
} as const;

interface CompositeUniqueMigrationSpec {
  table: string;
  column: string;
  mode: 'UNIQUE' | 'PRIMARY_KEY';
}

const COMPOSITE_UNIQUE_SPECS: ReadonlyArray<CompositeUniqueMigrationSpec> = [
  { table: 'activities', column: 'activity_key', mode: 'UNIQUE' },
  { table: 'partners', column: 'code', mode: 'UNIQUE' },
  { table: 'projects', column: 'reference', mode: 'UNIQUE' },
  { table: 'invoices', column: 'number', mode: 'UNIQUE' },
  { table: 'expenses', column: 'reference', mode: 'UNIQUE' },
  { table: 'stock_products', column: 'sku', mode: 'UNIQUE' },
  { table: 'purchase_orders', column: 'number', mode: 'UNIQUE' },
  { table: 'employees', column: 'employee_code', mode: 'UNIQUE' },
  { table: 'assets', column: 'code', mode: 'UNIQUE' },
  { table: 'contracts', column: 'reference', mode: 'UNIQUE' },
  { table: 'approvals', column: 'reference', mode: 'UNIQUE' },
  { table: 'journal_entries', column: 'entry_number', mode: 'UNIQUE' },
  { table: 'notifications', column: 'dedupe_key', mode: 'UNIQUE' },
  { table: 'accounting_periods', column: 'code', mode: 'PRIMARY_KEY' },
];

function hasLegacySingleColumnConstraint(db: DatabaseSync, spec: CompositeUniqueMigrationSpec): boolean {
  if (spec.mode === 'PRIMARY_KEY') {
    const cols = db.prepare(`PRAGMA table_info(${spec.table})`).all() as Array<{ name: string; pk: number }>;
    const pkCols = cols.filter((c) => Number(c.pk) > 0).map((c) => c.name);
    return pkCols.length === 1 && pkCols[0] === spec.column;
  }
  const indexes = db.prepare(`PRAGMA index_list(${spec.table})`).all() as Array<{ name: string; unique: number; origin: string }>;
  for (const idx of indexes) {
    if (Number(idx.unique) !== 1) continue;
    const info = db.prepare(`PRAGMA index_info("${idx.name.replace(/"/g, '""')}")`).all() as Array<{ name: string }>;
    if (info.length === 1 && info[0]?.name === spec.column) {
      return true;
    }
  }
  return false;
}

function buildRebuiltTableSql(originalSql: string, spec: CompositeUniqueMigrationSpec): string {
  const newName = `${spec.table}__mt_new`;
  let sql = originalSql.trim().replace(/;+\s*$/, '');
  sql = sql.replace(new RegExp(`^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?["\`]?${spec.table}["\`]?`, 'i'), `CREATE TABLE ${newName}`);

  if (spec.mode === 'PRIMARY_KEY') {
    const pkPattern = new RegExp(`(\\b${spec.column}\\s+TEXT\\s+)PRIMARY\\s+KEY`, 'i');
    if (!pkPattern.test(sql)) {
      throw new Error(`Impossible de localiser PRIMARY KEY sur ${spec.table}.${spec.column}`);
    }
    sql = sql.replace(pkPattern, '$1NOT NULL');
    const closeIdx = sql.lastIndexOf(')');
    sql = `${sql.slice(0, closeIdx)}, PRIMARY KEY (company_id, ${spec.column}))`;
  } else {
    const uniqPattern = new RegExp(`(\\b${spec.column}\\s+TEXT\\s+)UNIQUE(\\s+NOT\\s+NULL)`, 'i');
    const uniqPatternAlt = new RegExp(`(\\b${spec.column}\\s+TEXT\\s+)NOT\\s+NULL\\s+UNIQUE`, 'i');
    if (uniqPattern.test(sql)) {
      sql = sql.replace(uniqPattern, '$1$2');
    } else if (uniqPatternAlt.test(sql)) {
      sql = sql.replace(uniqPatternAlt, '$1NOT NULL');
    } else {
      throw new Error(`Impossible de localiser UNIQUE sur ${spec.table}.${spec.column}`);
    }
    const closeIdx = sql.lastIndexOf(')');
    sql = `${sql.slice(0, closeIdx)}, UNIQUE (company_id, ${spec.column}))`;
  }
  return sql;
}

function migrateGlobalUniqueConstraintsToCompanyScoped(db: DatabaseSync): void {
  const pending = COMPOSITE_UNIQUE_SPECS.filter((spec) => hasLegacySingleColumnConstraint(db, spec));
  if (pending.length === 0) return;

  // If the database already holds real records, take an automatic atomic pre-migration backup on disk.
  try {
    const hasRows =
      Number((db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt || 0) > 0 ||
      Number((db.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt: number }).cnt || 0) > 0;
    if (hasRows && fs.existsSync(DB_PATH)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const snapName = `revetement_pre_migration_mt_${stamp}.sqlite`;
      const snapPath = path.resolve(BACKUP_DIR, snapName);
      if (snapPath.startsWith(BACKUP_DIR + path.sep)) {
        const escaped = snapPath.replace(/'/g, "''");
        db.exec(`VACUUM INTO '${escaped}';`);
        const meta = sha256File(snapPath);
        db.prepare(
          'INSERT OR IGNORE INTO backup_records (file_name, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?)'
        ).run(snapName, meta.sizeBytes, meta.sha256, new Date().toISOString());
      }
    }
  } catch (err) {
    console.warn('[REVÊTEMENT] Pre-migration snapshot skipped:', err instanceof Error ? err.message : err);
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const spec of pending) {
      const tableMeta = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(spec.table) as { sql?: string } | undefined;
      if (!tableMeta?.sql) continue;

      const secondaryIndexes = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL")
        .all(spec.table) as Array<{ sql: string }>;

      const cols = (db.prepare(`PRAGMA table_info(${spec.table})`).all() as Array<{ name: string }>).map((c) => c.name);
      if (!cols.includes('company_id')) {
        throw new Error(`La table ${spec.table} ne possède pas la colonne company_id.`);
      }
      const colList = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
      const rebuiltSql = buildRebuiltTableSql(tableMeta.sql, spec);

      db.exec(`DROP TABLE IF EXISTS ${spec.table}__mt_new;`);
      db.exec(rebuiltSql);
      db.exec(`INSERT INTO ${spec.table}__mt_new (${colList}) SELECT ${colList} FROM ${spec.table};`);
      db.exec(`DROP TABLE ${spec.table};`);
      db.exec(`ALTER TABLE ${spec.table}__mt_new RENAME TO ${spec.table};`);

      for (const idx of secondaryIndexes) {
        if (idx.sql) db.exec(`${idx.sql};`);
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    db.exec('PRAGMA foreign_keys = ON;');
    throw err;
  }
  db.exec('PRAGMA foreign_keys = ON;');

  const fkViolations = db.prepare('PRAGMA foreign_key_check;').all() as Array<unknown>;
  if (fkViolations.length > 0) {
    console.warn(`[REVÊTEMENT] ${fkViolations.length} foreign key violation(s) detected after multi-tenant constraint migration.`);
  }
}

function seedUpgradeDefaults(db: DatabaseSync): void {
  // Application-level monitoring defaults only; never seed company or demo records.
  const defaults: Array<[string, string, string, number, string, number, string, number[]]> = [
    ['ASSET_MAINTENANCE', 'Maintenance véhicules & matériel', 'Alerte avant l’échéance de révision ou d’entretien planifié.', 30, 'HIGH', 24, 'DEADLINE', [30, 15, 7, 3, 0]],
    ['ASSET_INSPECTION', 'Contrôle technique', 'Alerte avant expiration du contrôle technique réglementaire.', 30, 'HIGH', 24, 'DEADLINE', [30, 15, 7, 3, 0]],
    ['ASSET_INSURANCE', 'Expiration assurances', 'Alerte de renouvellement des polices d’assurance flotte et matériel.', 45, 'HIGH', 168, 'DEADLINE', [45, 30, 15, 7, 3, 0]],
    ['CONTRACT_EXPIRY', 'Échéance des contrats & accords', 'Surveille la date de fin et le délai de préavis de renouvellement.', 30, 'HIGH', 168, 'DEADLINE', [30, 15, 7, 3, 0]],
    ['EMPLOYEE_CONTRACT_EXPIRY', 'Fin de contrat collaborateurs (CDD/Mission)', 'Prévient les responsables RH avant l’échéance d’un CDD ou mission.', 30, 'HIGH', 168, 'HR', [30, 15, 7, 3, 0]],
    ['DOCUMENT_EXPIRY', 'Renouvellement de documents', 'Alerte sur les certificats, attestations et fiches avec date d’expiration.', 30, 'MEDIUM', 168, 'DEADLINE', [30, 15, 7, 3, 0]],
    ['STOCK_LOW', 'Stock minimum atteint', 'Signale tout article dont la quantité disponible atteint le seuil minimum.', 0, 'HIGH', 24, 'STOCK', [0]],
    ['STOCK_OUT', 'Rupture de stock critique', 'Signale immédiatement tout produit ou matériau épuisé (quantité ≤ 0).', 0, 'URGENT', 12, 'STOCK', [0]],
    ['INVOICE_DUE', 'Échéances & factures impayées', 'Rappelle les factures arrivant à échéance ou en retard de paiement.', 15, 'URGENT', 24, 'FINANCE', [15, 7, 3, 0]],
    ['TASK_OVERDUE', 'Tâches en retard ou imminentes', 'Suit les échéances opérationnelles des tâches non terminées.', 3, 'MEDIUM', 24, 'DEADLINE', [3, 1, 0]],
    ['PROJECT_DEADLINE', 'Échéances de chantiers', 'Alerte avant et après la date de livraison prévue d’un chantier actif.', 15, 'HIGH', 24, 'DEADLINE', [15, 7, 3, 0]],
    ['CALENDAR_EVENT', 'Rendez-vous & agenda', 'Rappelle les réunions, visites techniques et événements planifiés.', 1, 'MEDIUM', 12, 'DEADLINE', [1, 0]],
    ['LEAVE_REQUEST_PENDING', 'Demandes de congé en attente', 'Rappelle aux responsables les demandes de congé à arbitrer avant départ.', 7, 'MEDIUM', 24, 'HR', [7, 3, 0]],
  ];

  const insRule = db.prepare(
    `INSERT OR IGNORE INTO notification_rules (rule_key, label, description, days_ahead, priority, enabled, repeat_interval_hours, category, intervals_json, overdue_enabled)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 1)`
  );
  const backfillIntervals = db.prepare(
    `UPDATE notification_rules
     SET category = ?, intervals_json = ?
     WHERE rule_key = ? AND (intervals_json IS NULL OR intervals_json = '' OR intervals_json = '[]')`
  );
  for (const [key, label, desc, daysAhead, priority, repeatHours, category, intervals] of defaults) {
    const intervalsJson = JSON.stringify(intervals);
    insRule.run(key, label, desc, daysAhead, priority, repeatHours, category, intervalsJson);
    backfillIntervals.run(category, intervalsJson, key);
  }

  // Neutral Algerian SCF chart of accounts (structural reference only; zero transactions)
  const now = new Date().toISOString();
  const insAccount = db.prepare(
    `INSERT OR IGNORE INTO accounting_accounts (code, name, account_class, type, company_id, is_system, is_active, created_at)
     VALUES (?, ?, ?, ?, 'default', ?, 1, ?)`
  );
  for (const acc of DEFAULT_SCF_ACCOUNTS) {
    insAccount.run(acc.code, acc.name, acc.accountClass, acc.type, acc.isSystem ? 1 : 0, now);
  }

  // Neutral versioned Algerian tax rules (all marked REQUIRES_PROFESSIONAL_VALIDATION)
  const existingTaxRules = Number((db.prepare('SELECT COUNT(*) AS cnt FROM tax_rules').get() as { cnt: number }).cnt);
  if (existingTaxRules === 0) {
    const insTaxRule = db.prepare(
      `INSERT INTO tax_rules (
         id, rule_key, name, tax_type, rate_bps, calculation_method, eligible_regime,
         effective_from, effective_to, legal_reference, validation_status, notes, is_active, company_id, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'default', ?)`
    );
    for (const rule of DEFAULT_ALGERIAN_TAX_RULES) {
      insTaxRule.run(
        `txr-${rule.ruleKey.toLowerCase()}`,
        rule.ruleKey,
        rule.name,
        rule.taxType,
        rule.rateBps,
        rule.calculationMethod,
        rule.eligibleRegime,
        rule.effectiveFrom,
        rule.effectiveTo,
        rule.legalReference,
        rule.validationStatus,
        rule.notes,
        rule.isActive ? 1 : 0,
        now
      );
    }
  }

  // Ensure the default company row exists (mirrored from company_settings without wiping user data)
  const settings = db
    .prepare("SELECT company_name, tax_regime, rc_number, nif, nis, ai_number, currency, default_tva_bps FROM company_settings WHERE id = 'default'")
    .get() as Record<string, unknown> | undefined;
  db.prepare(
    `INSERT OR IGNORE INTO companies (id, name, tax_regime, rc_number, nif, nis, ai_number, currency, default_tva_bps, is_active, created_at, updated_at)
     VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    String(settings?.company_name || ''),
    String(settings?.tax_regime || 'REEL_TVA'),
    String(settings?.rc_number || ''),
    String(settings?.nif || ''),
    String(settings?.nis || ''),
    String(settings?.ai_number || ''),
    String(settings?.currency || 'DZD'),
    Number(settings?.default_tva_bps ?? 0),
    now,
    now
  );

  // Backfill default company memberships for existing users (idempotent)
  db.prepare(
    `INSERT OR IGNORE INTO company_memberships (user_id, company_id, role, created_at)
     SELECT id, 'default', role, ? FROM users`
  ).run(now);
}

function seedIfEmpty(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM company_settings').get() as { cnt: number };
  if (Number(existing.cnt) > 0) return;

  // Neutral preferences only. The owner enters the actual company identity during setup.
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO company_settings (id, company_name, legal_form, tax_id, address, phone, email, currency, default_tva_bps, default_language, offline_note_drafts, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('default', '', '', '', '', '', '', 'DZD', 0, 'fr', 1, now);
}

export function logAudit(
  actorName: string,
  actorRole: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  details?: {
    companyId?: string;
    sessionId?: string | null;
    prevValue?: unknown;
    newValue?: unknown;
  }
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_events (id, actor_name, actor_role, action, entity_type, entity_id, summary, company_id, session_id, prev_value_json, new_value_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `aud-${crypto.randomUUID().slice(0, 8)}`,
    actorName,
    actorRole,
    action,
    entityType,
    entityId,
    summary,
    details?.companyId || 'default',
    details?.sessionId ?? null,
    details?.prevValue !== undefined ? JSON.stringify(details.prevValue) : null,
    details?.newValue !== undefined ? JSON.stringify(details.newValue) : null,
    new Date().toISOString()
  );
}

/**
 * Keeps projects.actual_cost_minor synchronized with real material OUT costs
 * (using movement cost snapshots) and APPROVED/PAID project expenses (HT).
 */
export function recalculateProjectActualCost(db: DatabaseSync, projectId: string, companyId?: string): number {
  const matRow = (
    companyId
      ? db
          .prepare(
            `SELECT COALESCE(SUM(ROUND(m.quantity * COALESCE(m.unit_cost_minor, p.unit_cost_minor))), 0) AS cost_minor
             FROM stock_movements m
             JOIN stock_products p ON p.id = m.product_id
             WHERE m.project_id = ? AND m.company_id = ? AND m.kind = 'OUT'`
          )
          .get(projectId, companyId)
      : db
          .prepare(
            `SELECT COALESCE(SUM(ROUND(m.quantity * COALESCE(m.unit_cost_minor, p.unit_cost_minor))), 0) AS cost_minor
             FROM stock_movements m
             JOIN stock_products p ON p.id = m.product_id
             WHERE m.project_id = ? AND m.kind = 'OUT'`
          )
          .get(projectId)
  ) as { cost_minor: number } | undefined;
  const expRow = (
    companyId
      ? db
          .prepare(
            `SELECT COALESCE(SUM(amount_ht_minor), 0) AS ht_minor
             FROM expenses
             WHERE project_id = ? AND company_id = ? AND status IN ('APPROVED','PAID')`
          )
          .get(projectId, companyId)
      : db
          .prepare(
            `SELECT COALESCE(SUM(amount_ht_minor), 0) AS ht_minor
             FROM expenses
             WHERE project_id = ? AND status IN ('APPROVED','PAID')`
          )
          .get(projectId)
  ) as { ht_minor: number } | undefined;
  const totalMinor = Math.max(0, Math.trunc(Number(matRow?.cost_minor ?? 0)) + Math.trunc(Number(expRow?.ht_minor ?? 0)));
  if (companyId) {
    db.prepare('UPDATE projects SET actual_cost_minor = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(
      totalMinor,
      new Date().toISOString(),
      projectId,
      companyId
    );
  } else {
    db.prepare('UPDATE projects SET actual_cost_minor = ?, updated_at = ? WHERE id = ?').run(
      totalMinor,
      new Date().toISOString(),
      projectId
    );
  }
  return totalMinor;
}

export function createNotification(params: {
  companyId?: string;
  dedupeKey: string;
  recipientRole?: string;
  title: string;
  summary: string;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  category?: string;
  ruleKey?: string | null;
  eventKey?: string | null;
  intervalDays?: number | null;
  dueDate?: string | null;
  sensitive?: boolean;
  linkedModule: string;
  linkedId?: string | null;
}): boolean {
  const db = getDb();
  const companyId = params.companyId || 'default';
  const result = db.prepare(
    `INSERT OR IGNORE INTO notifications (
       id, company_id, dedupe_key, recipient_role, title, summary, priority, category, rule_key, event_key, interval_days, due_date,
       is_read, is_archived, sensitive, linked_module, linked_id, created_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)`
  ).run(
    `ntf-${crypto.randomUUID().slice(0, 8)}`,
    companyId,
    params.dedupeKey,
    params.recipientRole || 'ALL',
    params.title,
    params.summary,
    params.priority || 'MEDIUM',
    params.category || 'GENERAL',
    params.ruleKey || null,
    params.eventKey || null,
    params.intervalDays ?? null,
    params.dueDate || null,
    params.sensitive ? 1 : 0,
    params.linkedModule,
    params.linkedId || null,
    new Date().toISOString()
  );
  return Number(result.changes ?? 0) > 0;
}
