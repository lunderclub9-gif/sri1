import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { BACKUP_DIR, UPLOAD_DIR, createDatabaseBackup, getDb } from '../db';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_RESET !== 'YES') {
    throw new Error(
      'Refusing to run reset-demo-workspace in production without ALLOW_PRODUCTION_RESET=YES.'
    );
  }
  const terminal = readline.createInterface({ input: stdin, output: stdout });
  const answer = await terminal.question(
    'This will permanently clear all company/demo records and uploaded files after making a backup. Type RESET REVETEMENT DATA to continue: '
  );
  terminal.close();

  if (answer !== 'RESET REVETEMENT DATA') {
    console.log('Reset cancelled. No data was changed.');
    return;
  }

  const db = getDb();
  const backup = await createDatabaseBackup('pre_clean');
  const uploadSnapshot = path.join(BACKUP_DIR, `${backup.fileName}.all-uploads`);
  if (fs.existsSync(UPLOAD_DIR)) {
    fs.cpSync(UPLOAD_DIR, uploadSnapshot, { recursive: true, errorOnExist: false });
  }

  const preservedTables = new Set(['backup_records', 'notification_rules']);
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>;

  db.exec('PRAGMA defer_foreign_keys = ON;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const { name } of tables) {
      if (preservedTables.has(name) || name === 'company_settings') continue;
      const safeName = name.replace(/"/g, '""');
      db.exec(`DELETE FROM "${safeName}";`);
    }

    db.prepare('DELETE FROM company_settings').run();
    db.prepare(
      `INSERT INTO company_settings (id, company_name, legal_form, tax_id, address, phone, email, currency, default_tva_bps, default_language, offline_note_drafts, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('default', '', '', '', '', '', '', 'DZD', 1900, 'fr', 1, new Date().toISOString());

    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }

  if (fs.existsSync(UPLOAD_DIR)) {
    for (const entry of fs.readdirSync(UPLOAD_DIR)) {
      fs.rmSync(path.join(UPLOAD_DIR, entry), { recursive: true, force: true });
    }
  }

  console.log('Production workspace cleaned successfully.');
  console.log(`Database backup: ${path.join(BACKUP_DIR, backup.fileName)}`);
  console.log(`Uploaded files snapshot: ${uploadSnapshot}`);
  console.log('All business records and user accounts are empty. The first owner must complete setup on next launch.');
  console.log('System notification rules and backup history were preserved.');
}

main().catch((error) => {
  console.error('Workspace reset failed:', error);
  process.exitCode = 1;
});
