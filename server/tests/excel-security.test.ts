import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import express from 'express';

// Isolate all SQLite DB, uploads, and backups inside a disposable temp directory
// BEFORE importing server/db.ts so the workspace database is never touched.
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-xlsx-sec-'));
process.env.REVETEMENT_DATA_DIR = tempRoot;
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { adminRouter } = await import('../routes/admin');

const require = createRequire(import.meta.url);
// Resolve the exact overridden transitive packages installed under exceljs
const exceljsRequire = createRequire(require.resolve('exceljs'));
const unzipper = exceljsRequire('unzipper') as {
  Extract: (opts: { path: string }) => NodeJS.ReadWriteStream & { promise: () => Promise<void> };
};
const uuidPkg = exceljsRequire('uuid/package.json') as { version: string };
const unzipperPkg = exceljsRequire('unzipper/package.json') as { version: string };
const uuidMod = exceljsRequire('uuid') as { v4: () => string; validate: (s: string) => boolean };

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds an uncompressed (STORE) ZIP buffer with exact custom entry names,
 * allowing verification of Zip Slip & sibling-prefix traversal handling.
 */
function buildStoredZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf-8');
    const dataBuf = Buffer.from(entry.content, 'utf-8');
    const sum = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); // method: STORE
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central directory signature
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

let server: http.Server;
let baseUrl = '';
let authToken = '';
let ownerId = '';

before(async () => {
  dbMod.getDb();
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', adminRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Owner XLSX Test',
      email: 'xlsx-owner@revetement.local',
      password: 'StrongPassword#2026',
    }),
  });
  assert.equal(setupRes.status, 200);
  const setupData = (await setupRes.json()) as { token: string; user: { id: string } };
  authToken = setupData.token;
  ownerId = setupData.user.id;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('ExcelJS scoped override security & compatibility', () => {
  it('resolves overridden unzipper 0.12.5 and CommonJS-compatible uuid 11.1.1 under exceljs', () => {
    assert.equal(unzipperPkg.version, '0.12.5');
    assert.equal(uuidPkg.version, '11.1.1');
    const generated = uuidMod.v4();
    assert.equal(uuidMod.validate(generated), true);
  });

  it('creates, exports, reloads (buffer & file), and streams XLSX with conditional formatting (uuid v4)', async () => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'REVÊTEMENT ERP';
    wb.created = new Date('2026-12-22T00:00:00Z');

    const sheet = wb.addWorksheet('Synthèse Test');
    sheet.columns = [
      { header: 'Référence', key: 'ref', width: 16 },
      { header: 'Libellé', key: 'label', width: 32 },
      { header: 'Montant HT (DA)', key: 'ht', width: 20 },
      { header: 'Progression', key: 'progress', width: 16 },
    ];
    sheet.addRows([
      { ref: 'CH-2026-01', label: 'Revêtement époxy atelier', ht: 1250000.5, progress: 85 },
      { ref: 'CH-2026-02', label: 'Sablage & peinture charpente', ht: 480000, progress: 40 },
    ]);
    sheet.addRow({ ref: 'TOTAL', label: 'Total HT', ht: { formula: 'SUM(C2:C3)', result: 1730000.5 }, progress: 62.5 });

    // Triggers cf-rule-ext-xform.js -> require('uuid').v4()
    sheet.addConditionalFormatting({
      ref: 'D2:D3',
      rules: [
        {
          type: 'dataBar',
          priority: 1,
          minLength: 0,
          maxLength: 100,
          cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 100 }],
        },
      ],
    });
    sheet.addConditionalFormatting({
      ref: 'D2:D3',
      rules: [
        {
          type: 'iconSet',
          priority: 2,
          iconSet: '3Triangles',
          cfvo: [{ type: 'percent', value: 0 }, { type: 'percent', value: 33 }, { type: 'percent', value: 67 }],
        },
      ],
    });

    // Export to buffer and reload
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    assert.ok(buf.length > 2000, 'XLSX buffer should be non-empty');

    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(buf as unknown as ArrayBuffer);
    const rs = reloaded.getWorksheet('Synthèse Test');
    assert.ok(rs);
    assert.equal(rs.getCell('A2').value, 'CH-2026-01');
    assert.equal(rs.getCell('B2').value, 'Revêtement époxy atelier');
    assert.equal(rs.getCell('C2').value, 1250000.5);
    assert.equal((rs.getCell('C4').value as { formula?: string }).formula, 'SUM(C2:C3)');

    // Export to file and reload via WorkbookReader (exercises exceljs -> unzipper)
    const xlsxPath = path.join(tempRoot, 'compat-test.xlsx');
    await wb.xlsx.writeFile(xlsxPath);

    const reader = new ExcelJS.stream.xlsx.WorkbookReader(xlsxPath, {
      entries: 'emit',
      sharedStrings: 'cache',
      worksheets: 'emit',
    });

    const streamedRows: unknown[][] = [];
    for await (const worksheetReader of reader) {
      for await (const row of worksheetReader) {
        streamedRows.push(row.values as unknown[]);
      }
    }
    assert.equal(streamedRows.length, 4);
    assert.equal((streamedRows[1] as unknown[])[1], 'CH-2026-01');
    assert.equal((streamedRows[2] as unknown[])[2], 'Sablage & peinture charpente');
  });

  it('exports the real ERP multi-sheet XLSX report cleanly on an empty database with all 8 worksheets and headers', async () => {
    const res = await fetch(`${baseUrl}/api/reports/export/xlsx`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(res.status, 200);
    assert.match(
      res.headers.get('content-type') || '',
      /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/
    );
    const body = Buffer.from(await res.arrayBuffer());
    assert.ok(body.length > 5000, 'ERP XLSX export should be non-empty');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(body as unknown as ArrayBuffer);
    const names = wb.worksheets.map((w) => w.name);
    assert.deepEqual(names, [
      'Synthèse',
      'Chantiers',
      'Activités',
      'Finance',
      'Contrats',
      'Stock',
      'Parc & Maintenance',
      'RH',
    ]);

    const chantiers = wb.getWorksheet('Chantiers')!;
    assert.equal(chantiers.rowCount, 1, 'Empty database must export header row only for Chantiers');
    const headers = (chantiers.getRow(1).values as unknown[]).slice(1);
    assert.deepEqual(headers, [
      'Référence',
      'Nom du chantier',
      'Statut',
      'Surface (m²)',
      'Échéance',
      'Budget (DA)',
      'Coût réel (DA)',
      'CA (DA)',
      'Marge (DA)',
    ]);
  });

  it('exports populated project rows accurately when real records exist in the isolated test database', async () => {
    const db = dbMod.getDb();
    const now = new Date().toISOString();
    const partnerId = 'tst-prt-xlsx';
    const activityId = 'tst-act-xlsx';
    const projectId = 'tst-prj-xlsx';
    const linkId = 'tst-pa-xlsx';
    const year = new Date().getUTCFullYear();
    const ref = `CH-${year}-001`;

    db.prepare(
      `INSERT INTO partners (id, kind, code, name, sector, created_at)
       VALUES (?, 'CUSTOMER', 'CLI-XLSX-1', 'Client Fixture XLSX', 'Industrie', ?)`
    ).run(partnerId, now);
    db.prepare(
      `INSERT INTO activities (id, activity_key, display_name, created_at, updated_at)
       VALUES (?, 'resine-xlsx-test', 'Résine Test', ?, ?)`
    ).run(activityId, now, now);
    db.prepare(
      `INSERT INTO projects (id, reference, name, customer_id, site_address, substrate, surface_m2, manager_id, status, progress_percent, budget_minor, actual_cost_minor, revenue_minor, start_date, due_date, updated_at)
       VALUES (?, ?, 'Chantier Fixture Export', ?, 'Zone Test', 'Béton', 250, ?, 'PLANNED', 0, 50000000, 10000000, 75000000, ?, ?, ?)`
    ).run(projectId, ref, partnerId, ownerId, `${year}-01-10`, `${year}-03-10`, now);
    db.prepare(
      `INSERT INTO project_activities (id, project_id, activity_id, sequence_order, allocation_percent, surface_m2, estimated_cost_minor, actual_cost_minor, status)
       VALUES (?, ?, ?, 1, 100, 250, 50000000, 10000000, 'PENDING')`
    ).run(linkId, projectId, activityId);

    try {
      const res = await fetch(`${baseUrl}/api/reports/export/xlsx`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      assert.equal(res.status, 200);
      assert.match(
        res.headers.get('content-type') || '',
        /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/
      );
      const body = Buffer.from(await res.arrayBuffer());
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(body as unknown as ArrayBuffer);

      const chantiers = wb.getWorksheet('Chantiers')!;
      assert.equal(chantiers.rowCount, 2);
      assert.equal(chantiers.getCell('A2').value, ref);
      assert.equal(chantiers.getCell('B2').value, 'Chantier Fixture Export');
      assert.equal(chantiers.getCell('D2').value, 250);
    } finally {
      db.prepare('DELETE FROM project_activities WHERE id = ?').run(linkId);
      db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
      db.prepare('DELETE FROM activities WHERE id = ?').run(activityId);
      db.prepare('DELETE FROM partners WHERE id = ?').run(partnerId);
    }
  });

  it('blocks Zip Slip and sibling-prefix path traversal when extracting crafted archives', async () => {
    const sandboxBase = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-slip-'));
    const extractDir = path.join(sandboxBase, 'target');
    const siblingDir = path.join(sandboxBase, 'target-evil');
    fs.mkdirSync(extractDir, { recursive: true });

    const maliciousZip = buildStoredZip([
      { name: 'safe/hello.txt', content: 'allowed' },
      { name: '../target-evil/pwned.txt', content: 'BLOCKED_SIBLING' },
      { name: '..\\target-evil\\win-pwned.txt', content: 'BLOCKED_BACKSLASH' },
      { name: '../../escaped.txt', content: 'BLOCKED_PARENT' },
    ]);

    try {
      const extractor = unzipper.Extract({ path: extractDir });
      await Readable.from(maliciousZip).pipe(extractor).promise();

      // Safe nested file must exist inside extraction root
      const safeFile = path.join(extractDir, 'safe', 'hello.txt');
      assert.equal(fs.existsSync(safeFile), true);
      assert.equal(fs.readFileSync(safeFile, 'utf-8'), 'allowed');

      // Sibling-prefix directory and escaped files must NOT exist
      assert.equal(fs.existsSync(siblingDir), false, 'Sibling-prefix directory must never be created');
      assert.equal(fs.existsSync(path.join(siblingDir, 'pwned.txt')), false);
      assert.equal(fs.existsSync(path.join(siblingDir, 'win-pwned.txt')), false);
      assert.equal(fs.existsSync(path.join(sandboxBase, 'escaped.txt')), false);
      assert.equal(fs.existsSync(path.join(path.dirname(sandboxBase), 'escaped.txt')), false);

      // Ensure only "target" exists under sandboxBase
      assert.deepEqual(fs.readdirSync(sandboxBase), ['target']);
    } finally {
      fs.rmSync(sandboxBase, { recursive: true, force: true });
    }
  });
});
