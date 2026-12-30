import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { BACKUP_DIR, DATA_DIR, UNIQUE_CONSTRAINT_CLASSIFICATION, UPLOAD_DIR, createDatabaseBackup, deleteBackup, getDb, logAudit, restoreFromBackup, testRestoreToTemp, verifyBackupIntegrity } from '../db';
import { getActiveCompanyId, hashPassword, mapUserRow, normalizeUsername, requireAuth, requirePermission, USERNAME_REGEX } from '../auth';
import { sanitizeFileName } from '../security';
import { BUSINESS_GUIDES } from '../businessGuides';
import { allocateProjectMetricsByActivity } from '../../src/domain/finance';
import { ALGERIA_CASH_TVA_THRESHOLD_MINOR, LOCALIZATION_PACKS } from '../../src/domain/localization';
import type { ProjectActivityLink } from '../../src/types/domain';

export const adminRouter = Router();
adminRouter.use(requireAuth);

// --- REPORTS & ACTIVITY-BASED ANALYTICS (Non-double-counted!) ---
adminRouter.get('/reports/analytics', requirePermission('reports', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const projects = db.prepare('SELECT id, reference, name, status, surface_m2, budget_minor, actual_cost_minor, revenue_minor FROM projects WHERE company_id = ?').all(companyId);
  const paStmt = db.prepare(
    `SELECT pa.*, a.activity_key, a.display_name, a.color_hex
     FROM project_activities pa JOIN activities a ON a.id = pa.activity_id
     WHERE pa.project_id = ? ORDER BY pa.sequence_order ASC`
  );

  const hydrated = projects.map((p) => ({
    id: String(p.id),
    reference: String(p.reference),
    name: String(p.name),
    status: String(p.status),
    surfaceM2: Number(p.surface_m2),
    budgetMinor: Number(p.budget_minor),
    actualCostMinor: Number(p.actual_cost_minor),
    revenueMinor: Number(p.revenue_minor),
    marginMinor: Number(p.revenue_minor) - Number(p.actual_cost_minor),
    activities: paStmt.all(String(p.id)).map(
      (pa): ProjectActivityLink => ({
        id: String(pa.id),
        projectId: String(pa.project_id),
        activityId: String(pa.activity_id),
        activityKey: String(pa.activity_key),
        displayName: String(pa.display_name),
        colorHex: String(pa.color_hex),
        sequenceOrder: Number(pa.sequence_order),
        allocationPercent: Number(pa.allocation_percent),
        surfaceM2: Number(pa.surface_m2),
        estimatedCostMinor: Number(pa.estimated_cost_minor),
        actualCostMinor: Number(pa.actual_cost_minor),
        status: String(pa.status) as 'PENDING' | 'IN_PROGRESS' | 'DONE',
      })
    ),
  }));

  const activityBreakdown = allocateProjectMetricsByActivity(hydrated);
  const totalRevenueMinor = hydrated.reduce((s, p) => s + p.revenueMinor, 0);
  const totalCostMinor = hydrated.reduce((s, p) => s + p.actualCostMinor, 0);
  const totalSurfaceM2 = hydrated.reduce((s, p) => s + p.surfaceM2, 0);

  const stockItems = db
    .prepare('SELECT sku, name, category, unit, warehouse, available_qty, reserved_qty, min_qty, unit_cost_minor FROM stock_products WHERE company_id = ? ORDER BY name ASC')
    .all(companyId)
    .map((s) => ({
      sku: String(s.sku),
      name: String(s.name),
      category: String(s.category),
      unit: String(s.unit),
      warehouse: String(s.warehouse),
      availableQty: Number(s.available_qty),
      reservedQty: Number(s.reserved_qty),
      minQty: Number(s.min_qty),
      unitCostMinor: Number(s.unit_cost_minor),
      valuationMinor: Math.round((Number(s.available_qty) + Number(s.reserved_qty)) * Number(s.unit_cost_minor)),
    }));

  const fleetItems = db
    .prepare('SELECT code, name, kind, category, registration_number, condition_state, usage_hours_or_km, usage_unit, next_maintenance_date, technical_inspection_date, insurance_expiry, total_cost_minor FROM assets WHERE company_id = ? ORDER BY kind ASC, code ASC')
    .all(companyId)
    .map((a) => ({
      code: String(a.code),
      name: String(a.name),
      kind: String(a.kind),
      category: String(a.category),
      registrationNumber: String(a.registration_number || ''),
      conditionState: String(a.condition_state),
      usageHoursOrKm: Number(a.usage_hours_or_km),
      usageUnit: String(a.usage_unit),
      nextMaintenanceDate: String(a.next_maintenance_date),
      technicalInspectionDate: a.technical_inspection_date ? String(a.technical_inspection_date) : null,
      insuranceExpiry: a.insurance_expiry ? String(a.insurance_expiry) : null,
      totalCostMinor: Number(a.total_cost_minor),
    }));

  const contractRows = db
    .prepare('SELECT c.reference, c.title, c.kind, c.status, c.start_date, c.end_date, c.value_minor, c.auto_renew, p.name AS partner_name FROM contracts c LEFT JOIN partners p ON p.id = c.partner_id AND p.company_id = c.company_id WHERE c.company_id = ? ORDER BY c.end_date ASC')
    .all(companyId)
    .map((c) => ({
      reference: String(c.reference),
      title: String(c.title),
      kind: String(c.kind),
      status: String(c.status),
      startDate: String(c.start_date),
      endDate: String(c.end_date),
      valueMinor: Number(c.value_minor),
      autoRenew: Number(c.auto_renew) === 1,
      partnerName: c.partner_name ? String(c.partner_name) : null,
    }));

  const contractsSummary = {
    totalCount: contractRows.length,
    activeCount: contractRows.filter((c) => c.status === 'ACTIVE').length,
    expiredCount: contractRows.filter((c) => c.status === 'EXPIRED').length,
    activeValueMinor: contractRows.filter((c) => c.status === 'ACTIVE').reduce((s, c) => s + c.valueMinor, 0),
  };

  const employeeStats = db
    .prepare('SELECT department, COUNT(*) AS cnt, AVG(attendance_rate) AS avg_att FROM employees WHERE company_id = ? GROUP BY department ORDER BY cnt DESC')
    .all(companyId)
    .map((r) => ({
      department: String(r.department),
      count: Number(r.cnt),
      avgAttendance: Math.round(Number(r.avg_att || 0)),
    }));

  const monthNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
  const monthlyCashflow: Array<{ month: string; key: string; revenueMinor: number; expensesMinor: number; netMinor: number }> = [];
  const nowDate = new Date();
  for (let offset = 5; offset >= 0; offset -= 1) {
    const dt = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - offset, 1));
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const rev = Number(
      (
        db
          .prepare("SELECT COALESCE(SUM(total_ttc_minor), 0) AS s FROM invoices WHERE company_id = ? AND type = 'INVOICE' AND status != 'CANCELLED' AND substr(issue_date, 1, 7) = ?")
          .get(companyId, key) as { s: number }
      ).s
    );
    const exp = Number(
      (db.prepare('SELECT COALESCE(SUM(amount_ttc_minor), 0) AS s FROM expenses WHERE company_id = ? AND substr(expense_date, 1, 7) = ?').get(companyId, key) as { s: number }).s
    );
    monthlyCashflow.push({
      key,
      month: `${monthNames[dt.getUTCMonth()]} ${String(dt.getUTCFullYear()).slice(2)}`,
      revenueMinor: rev,
      expensesMinor: exp,
      netMinor: rev - exp,
    });
  }

  const stockValuationMinor = stockItems.reduce((s, x) => s + x.valuationMinor, 0);
  const fleetCostMinor = fleetItems.reduce((s, x) => s + x.totalCostMinor, 0);

  res.json({
    totals: {
      totalProjects: hydrated.length,
      totalSurfaceM2,
      totalRevenueMinor,
      totalCostMinor,
      totalMarginMinor: totalRevenueMinor - totalCostMinor,
      stockValuationMinor,
      fleetCostMinor,
    },
    projects: hydrated,
    activityBreakdown,
    monthlyCashflow,
    contractsSummary,
    contracts: contractRows,
    stockItems,
    fleetItems,
    employeesSummary: employeeStats,
  });
});

adminRouter.get('/reports/export/xlsx', requirePermission('reports', 'export'), async (req, res) => {
  try {
    const db = getDb();
    const companyId = getActiveCompanyId(req);
    const activeCompanyRow = db.prepare('SELECT name, currency FROM companies WHERE id = ?').get(companyId) as
      | { name: string; currency: string }
      | undefined;
    const legacyCompany = db.prepare('SELECT company_name, currency FROM company_settings WHERE id = ?').get('default') as {
      company_name: string;
      currency: string;
    };
    const company = {
      company_name: activeCompanyRow?.name || legacyCompany.company_name,
      currency: activeCompanyRow?.currency || legacyCompany.currency,
    };
    const money = (minor: number) => Math.round(minor) / 100;

    const wb = new ExcelJS.Workbook();
    wb.creator = company.company_name;
    wb.created = new Date();

    const styleHeader = (sheet: ExcelJS.Worksheet) => {
      const row = sheet.getRow(1);
      row.font = { bold: true, color: { argb: 'FFF5EFF1' }, size: 11 };
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4A1322' } };
      row.alignment = { vertical: 'middle', horizontal: 'left' };
      row.height = 24;
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
    };

    // 1. Synthèse
    const projects = db.prepare('SELECT id, reference, name, status, surface_m2, budget_minor, actual_cost_minor, revenue_minor, due_date FROM projects WHERE company_id = ? ORDER BY reference ASC').all(companyId);
    const totalRev = projects.reduce((s, p) => s + Number(p.revenue_minor), 0);
    const totalCost = projects.reduce((s, p) => s + Number(p.actual_cost_minor), 0);
    const totalSurf = projects.reduce((s, p) => s + Number(p.surface_m2), 0);
    const stockVal = Number((db.prepare('SELECT COALESCE(SUM((available_qty + reserved_qty) * unit_cost_minor), 0) AS v FROM stock_products WHERE company_id = ?').get(companyId) as { v: number }).v);
    const fleetVal = Number((db.prepare('SELECT COALESCE(SUM(total_cost_minor), 0) AS v FROM assets WHERE company_id = ?').get(companyId) as { v: number }).v);
    const ctrActive = Number((db.prepare("SELECT COALESCE(SUM(value_minor), 0) AS v FROM contracts WHERE company_id = ? AND status = 'ACTIVE'").get(companyId) as { v: number }).v);

    const summary = wb.addWorksheet('Synthèse');
    summary.columns = [
      { header: 'Indicateur', key: 'label', width: 38 },
      { header: 'Valeur', key: 'value', width: 22 },
    ];
    summary.addRows([
      { label: 'Entreprise', value: company.company_name },
      { label: 'Date d’export', value: new Date().toISOString().slice(0, 10) },
      { label: 'Nombre de chantiers', value: projects.length },
      { label: 'Surface totale (m²)', value: totalSurf },
      { label: `Chiffre d’affaires projets (${company.currency})`, value: money(totalRev) },
      { label: `Coûts réels projets (${company.currency})`, value: money(totalCost) },
      { label: `Marge nette (${company.currency})`, value: money(totalRev - totalCost) },
      { label: `Valeur du stock (${company.currency})`, value: money(stockVal) },
      { label: `Coûts cumulés flotte & matériel (${company.currency})`, value: money(fleetVal) },
      { label: `Valeur contrats actifs (${company.currency})`, value: money(ctrActive) },
    ]);
    styleHeader(summary);

    // 2. Chantiers
    const sProjects = wb.addWorksheet('Chantiers');
    sProjects.columns = [
      { header: 'Référence', key: 'ref', width: 14 },
      { header: 'Nom du chantier', key: 'name', width: 32 },
      { header: 'Statut', key: 'status', width: 16 },
      { header: 'Surface (m²)', key: 'surface', width: 14 },
      { header: 'Échéance', key: 'due', width: 14 },
      { header: 'Budget (DA)', key: 'budget', width: 18 },
      { header: 'Coût réel (DA)', key: 'cost', width: 18 },
      { header: 'CA (DA)', key: 'rev', width: 18 },
      { header: 'Marge (DA)', key: 'margin', width: 18 },
    ];
    for (const p of projects) {
      sProjects.addRow({
        ref: String(p.reference),
        name: String(p.name),
        status: String(p.status),
        surface: Number(p.surface_m2),
        due: String(p.due_date),
        budget: money(Number(p.budget_minor)),
        cost: money(Number(p.actual_cost_minor)),
        rev: money(Number(p.revenue_minor)),
        margin: money(Number(p.revenue_minor) - Number(p.actual_cost_minor)),
      });
    }
    styleHeader(sProjects);

    // 3. Activités
    const paStmt = db.prepare(
      `SELECT pa.*, a.activity_key, a.display_name, a.color_hex
       FROM project_activities pa JOIN activities a ON a.id = pa.activity_id
       WHERE pa.project_id = ? ORDER BY pa.sequence_order ASC`
    );
    const hydrated = projects.map((p) => ({
      id: String(p.id),
      surfaceM2: Number(p.surface_m2),
      budgetMinor: Number(p.budget_minor),
      actualCostMinor: Number(p.actual_cost_minor),
      revenueMinor: Number(p.revenue_minor),
      activities: paStmt.all(String(p.id)).map(
        (pa): ProjectActivityLink => ({
          id: String(pa.id),
          projectId: String(pa.project_id),
          activityId: String(pa.activity_id),
          activityKey: String(pa.activity_key),
          displayName: String(pa.display_name),
          colorHex: String(pa.color_hex),
          sequenceOrder: Number(pa.sequence_order),
          allocationPercent: Number(pa.allocation_percent),
          surfaceM2: Number(pa.surface_m2),
          estimatedCostMinor: Number(pa.estimated_cost_minor),
          actualCostMinor: Number(pa.actual_cost_minor),
          status: String(pa.status) as 'PENDING' | 'IN_PROGRESS' | 'DONE',
        })
      ),
    }));
    const surfaceByActivity = new Map<string, number>();
    for (const p of hydrated) {
      for (const pa of p.activities) {
        surfaceByActivity.set(pa.activityKey, (surfaceByActivity.get(pa.activityKey) || 0) + pa.surfaceM2);
      }
    }
    const sAct = wb.addWorksheet('Activités');
    sAct.columns = [
      { header: 'Activité', key: 'name', width: 24 },
      { header: 'Chantiers', key: 'count', width: 12 },
      { header: 'Surface (m²)', key: 'surface', width: 14 },
      { header: 'CA alloué (DA)', key: 'rev', width: 18 },
      { header: 'Coût alloué (DA)', key: 'cost', width: 18 },
      { header: 'Marge (DA)', key: 'margin', width: 18 },
    ];
    for (const a of allocateProjectMetricsByActivity(hydrated)) {
      sAct.addRow({
        name: a.displayName,
        count: a.projectCount,
        surface: surfaceByActivity.get(a.activityKey) || 0,
        rev: money(a.attributedRevenueMinor),
        cost: money(a.attributedCostMinor),
        margin: money(a.marginMinor),
      });
    }
    styleHeader(sAct);

    // 4. Finance
    const sFin = wb.addWorksheet('Finance');
    sFin.columns = [
      { header: 'Numéro', key: 'number', width: 16 },
      { header: 'Type', key: 'type', width: 12 },
      { header: 'Client', key: 'customer', width: 28 },
      { header: 'Statut', key: 'status', width: 14 },
      { header: 'Émission', key: 'issue', width: 14 },
      { header: 'Échéance', key: 'due', width: 14 },
      { header: 'HT (DA)', key: 'ht', width: 16 },
      { header: 'TVA (DA)', key: 'tva', width: 16 },
      { header: 'TTC (DA)', key: 'ttc', width: 16 },
      { header: 'Payé (DA)', key: 'paid', width: 16 },
    ];
    for (const inv of db.prepare('SELECT i.*, c.name AS customer_name FROM invoices i JOIN partners c ON c.id = i.customer_id AND c.company_id = i.company_id WHERE i.company_id = ? ORDER BY i.issue_date DESC').all(companyId)) {
      sFin.addRow({
        number: String(inv.number),
        type: String(inv.type),
        customer: String(inv.customer_name),
        status: String(inv.status),
        issue: String(inv.issue_date),
        due: String(inv.due_date),
        ht: money(Number(inv.total_ht_minor)),
        tva: money(Number(inv.total_tva_minor)),
        ttc: money(Number(inv.total_ttc_minor)),
        paid: money(Number(inv.paid_minor)),
      });
    }
    styleHeader(sFin);

    // 5. Contrats
    const sCtr = wb.addWorksheet('Contrats');
    sCtr.columns = [
      { header: 'Référence', key: 'ref', width: 16 },
      { header: 'Titre', key: 'title', width: 32 },
      { header: 'Type', key: 'kind', width: 20 },
      { header: 'Partenaire', key: 'partner', width: 24 },
      { header: 'Statut', key: 'status', width: 14 },
      { header: 'Début', key: 'start', width: 14 },
      { header: 'Fin', key: 'end', width: 14 },
      { header: 'Auto-renouvellement', key: 'auto', width: 20 },
      { header: 'Valeur (DA)', key: 'val', width: 16 },
    ];
    for (const c of db.prepare('SELECT c.*, p.name AS partner_name FROM contracts c LEFT JOIN partners p ON p.id = c.partner_id AND p.company_id = c.company_id WHERE c.company_id = ? ORDER BY c.end_date ASC').all(companyId)) {
      sCtr.addRow({
        ref: String(c.reference),
        title: String(c.title),
        kind: String(c.kind),
        partner: c.partner_name ? String(c.partner_name) : '—',
        status: String(c.status),
        start: String(c.start_date),
        end: String(c.end_date),
        auto: Number(c.auto_renew) === 1 ? 'Oui' : 'Non',
        val: money(Number(c.value_minor)),
      });
    }
    styleHeader(sCtr);

    // 6. Stock
    const sStock = wb.addWorksheet('Stock');
    sStock.columns = [
      { header: 'Code', key: 'sku', width: 14 },
      { header: 'Article', key: 'name', width: 30 },
      { header: 'Catégorie', key: 'cat', width: 18 },
      { header: 'Entrepôt', key: 'wh', width: 20 },
      { header: 'Disponible', key: 'avail', width: 12 },
      { header: 'Réservé', key: 'res', width: 12 },
      { header: 'Seuil min', key: 'min', width: 12 },
      { header: 'Coût unit. (DA)', key: 'unitCost', width: 16 },
      { header: 'Valorisation (DA)', key: 'val', width: 18 },
    ];
    for (const s of db.prepare('SELECT * FROM stock_products WHERE company_id = ? ORDER BY name ASC').all(companyId)) {
      sStock.addRow({
        sku: String(s.sku),
        name: String(s.name),
        cat: String(s.category),
        wh: String(s.warehouse),
        avail: Number(s.available_qty),
        res: Number(s.reserved_qty),
        min: Number(s.min_qty),
        unitCost: money(Number(s.unit_cost_minor)),
        val: money((Number(s.available_qty) + Number(s.reserved_qty)) * Number(s.unit_cost_minor)),
      });
    }
    styleHeader(sStock);

    // 7. Parc & Maintenance
    const sFleet = wb.addWorksheet('Parc & Maintenance');
    sFleet.columns = [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Immatriculation', key: 'reg', width: 18 },
      { header: 'Désignation', key: 'name', width: 28 },
      { header: 'Type', key: 'kind', width: 14 },
      { header: 'État', key: 'state', width: 16 },
      { header: 'Proch. maintenance', key: 'maint', width: 18 },
      { header: 'Contrôle technique', key: 'insp', width: 18 },
      { header: 'Assurance', key: 'ins', width: 14 },
      { header: 'Coût cumulé (DA)', key: 'cost', width: 18 },
    ];
    for (const a of db.prepare('SELECT * FROM assets WHERE company_id = ? ORDER BY kind ASC, code ASC').all(companyId)) {
      sFleet.addRow({
        code: String(a.code),
        reg: String(a.registration_number || '—'),
        name: String(a.name),
        kind: String(a.kind),
        state: String(a.condition_state),
        maint: String(a.next_maintenance_date),
        insp: a.technical_inspection_date ? String(a.technical_inspection_date) : '—',
        ins: a.insurance_expiry ? String(a.insurance_expiry) : '—',
        cost: money(Number(a.total_cost_minor)),
      });
    }
    styleHeader(sFleet);

    // 8. RH
    const sHr = wb.addWorksheet('RH');
    sHr.columns = [
      { header: 'Matricule', key: 'code', width: 14 },
      { header: 'Nom complet', key: 'name', width: 26 },
      { header: 'Poste', key: 'role', width: 24 },
      { header: 'Département', key: 'dept', width: 18 },
      { header: 'Contrat', key: 'ctype', width: 12 },
      { header: 'Fin de contrat', key: 'cend', width: 16 },
      { header: 'Statut', key: 'status', width: 14 },
      { header: 'Présence (%)', key: 'att', width: 14 },
    ];
    for (const e of db.prepare('SELECT * FROM employees WHERE company_id = ? ORDER BY employee_code ASC').all(companyId)) {
      sHr.addRow({
        code: String(e.employee_code),
        name: String(e.full_name),
        role: String(e.role_title),
        dept: String(e.department),
        ctype: String(e.contract_type),
        cend: e.contract_end_date ? String(e.contract_end_date) : '—',
        status: String(e.status),
        att: Number(e.attendance_rate),
      });
    }
    styleHeader(sHr);

    const fileName = `revetement-rapport-${new Date().toISOString().slice(0, 10)}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    await wb.xlsx.write(res);
    res.end();
    logAudit(req.auth!.user.fullName, req.auth!.user.role, 'REPORT_XLSX_EXPORTED', 'reports', fileName, 'Export Excel multi-onglets généré.');
  } catch (err) {
    console.error('[REVÊTEMENT] Erreur export Excel:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible de générer l’export Excel pour le moment.' });
  }
});

// --- ADMINISTRATION ---
adminRouter.get('/admin/overview', requirePermission('admin', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const users = db
    .prepare(
      `SELECT u.*
       FROM users u
       JOIN company_memberships m ON m.user_id = u.id
       WHERE m.company_id = ?
       ORDER BY u.created_at ASC`
    )
    .all(companyId)
    .map(mapUserRow);
  const activeCompanyRow = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) as Record<string, unknown> | undefined;
  const company = db.prepare('SELECT * FROM company_settings WHERE id = ?').get('default') as Record<string, unknown>;
  const auditEvents = db
    .prepare('SELECT * FROM audit_events WHERE company_id = ? ORDER BY created_at DESC LIMIT 80')
    .all(companyId)
    .map((a) => ({
      id: String(a.id),
      actorName: String(a.actor_name),
      actorRole: String(a.actor_role),
      action: String(a.action),
      entityType: String(a.entity_type),
      entityId: String(a.entity_id),
      summary: String(a.summary),
      createdAt: String(a.created_at),
    }));
  const backups =
    req.auth!.user.role === 'OWNER'
      ? db.prepare('SELECT * FROM backup_records ORDER BY created_at DESC').all().map((b) => ({
          fileName: String(b.file_name),
          sizeBytes: Number(b.size_bytes),
          sha256: String(b.sha256),
          createdAt: String(b.created_at),
        }))
      : [];

  res.json({
    company: {
      companyName: String(activeCompanyRow?.name || company.company_name),
      legalForm: String(activeCompanyRow?.legal_form || company.legal_form),
      taxId: String(activeCompanyRow?.nif || company.tax_id),
      address: String(activeCompanyRow?.address || company.address),
      phone: String(activeCompanyRow?.phone || company.phone),
      email: String(activeCompanyRow?.email || company.email),
      currency: String(activeCompanyRow?.currency || company.currency),
      defaultTvaBps: Number(activeCompanyRow?.default_tva_bps ?? company.default_tva_bps),
      defaultLanguage: String(activeCompanyRow?.default_language || company.default_language),
      autoBackupEnabled: Number(activeCompanyRow?.auto_backup_enabled ?? company.auto_backup_enabled ?? 1) === 1,
      autoBackupIntervalHours: Number(activeCompanyRow?.auto_backup_interval_hours ?? company.auto_backup_interval_hours ?? 24),
    },
    users,
    auditEvents,
    backups,
  });
});

// --- PUBLIC ACCOUNT REQUEST REVIEW ---
adminRouter.get('/admin/account-requests', requirePermission('admin', 'manage'), (req, res) => {
  const companyId = getActiveCompanyId(req);
  const rows = getDb().prepare(
    `SELECT id, full_name AS fullName, username, email, status, created_at AS createdAt,
            reviewed_at AS reviewedAt, reviewed_by AS reviewedBy, decision_note AS decisionNote
     FROM account_requests WHERE company_id = ? ORDER BY
       CASE status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END, created_at DESC
     LIMIT 200`
  ).all(companyId);
  res.json(rows);
});

adminRouter.post('/admin/account-requests/:id/decision', requirePermission('admin', 'manage'), (req, res) => {
  const id = String(req.params.id);
  const parsed = z.object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reason: z.string().trim().max(300).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Décision invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const now = new Date().toISOString();
  let createdUserId: string | null = null;
  try {
    db.exec('BEGIN IMMEDIATE;');
    const request = db.prepare(
      `SELECT * FROM account_requests WHERE id = ? AND company_id = ?`
    ).get(id, companyId) as Record<string, unknown> | undefined;
    if (!request) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Demande introuvable.' });
      return;
    }
    if (String(request.status) !== 'PENDING') {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'Cette demande a déjà été traitée.' });
      return;
    }

    if (parsed.data.decision === 'APPROVE') {
      const email = String(request.email).toLowerCase();
      const duplicate = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
      if (duplicate) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'Cette adresse e-mail est déjà associée à un compte. La demande reste en attente.' });
        return;
      }
      const reqUsername = normalizeUsername(request.username);
      if (reqUsername) {
        const dupUsername = db
          .prepare("SELECT id FROM users WHERE username IS NOT NULL AND username != '' AND LOWER(username) = ?")
          .get(reqUsername);
        if (dupUsername) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: "Ce nom d'utilisateur est déjà associé à un compte. La demande reste en attente." });
          return;
        }
      }
      if (!request.password_salt || !request.password_hash) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'La demande ne contient plus de données d’authentification valides.' });
        return;
      }
      createdUserId = `u-${crypto.randomUUID().slice(0, 12)}`;
      const fullName = String(request.full_name);
      const initials = fullName.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').toUpperCase().slice(0, 2) || 'RV';
      db.prepare(
        `INSERT INTO users
         (id, email, username, full_name, role, title, phone, avatar_initials, password_salt, password_hash, is_active, created_at)
         VALUES (?, ?, ?, ?, 'EMPLOYEE', 'Collaborateur', '', ?, ?, ?, 1, ?)`
      ).run(createdUserId, email, reqUsername || null, fullName, initials, String(request.password_salt), String(request.password_hash), now);
      db.prepare(
        `INSERT INTO company_memberships (user_id, company_id, role, created_at)
         VALUES (?, ?, 'EMPLOYEE', ?)`
      ).run(createdUserId, companyId, now);
    }

    const nextStatus = parsed.data.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    db.prepare(
      `UPDATE account_requests
       SET status = ?, password_salt = NULL, password_hash = NULL,
           reviewed_at = ?, reviewed_by = ?, decision_note = ?
       WHERE id = ? AND company_id = ? AND status = 'PENDING'`
    ).run(nextStatus, now, req.auth!.user.id, parsed.data.reason || '', id, companyId);
    db.exec('COMMIT;');
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch { /* transaction may already be closed */ }
    console.error('[REVÊTEMENT] Account request decision failed:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible de traiter la demande.' });
    return;
  }

  const approved = parsed.data.decision === 'APPROVE';
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    approved ? 'ACCOUNT_REQUEST_APPROVED' : 'ACCOUNT_REQUEST_REJECTED',
    'account_request',
    id,
    approved ? 'Demande de compte approuvée ; compte Collaborateur créé.' : 'Demande de compte rejetée.',
    { companyId, sessionId: req.auth?.sessionId }
  );
  res.json({ ok: true, status: approved ? 'APPROVED' : 'REJECTED', userId: createdUserId });
});

adminRouter.patch('/admin/company', requirePermission('admin', 'manage'), (req, res) => {
  const schema = z.object({
    companyName: z.string().min(2).max(120),
    legalForm: z.string().max(40).optional(),
    taxId: z.string().max(60).optional(),
    address: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    email: z.string().email().optional().or(z.literal('')),
    defaultTvaBps: z.number().int().min(0).max(5000).optional(),
    autoBackupEnabled: z.boolean().optional(),
    autoBackupIntervalHours: z.number().int().min(1).max(168).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Paramètres invalides.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE companies
     SET name = ?, legal_form = COALESCE(?, legal_form), nif = COALESCE(?, nif),
         address = COALESCE(?, address), phone = COALESCE(?, phone), email = COALESCE(?, email),
         default_tva_bps = COALESCE(?, default_tva_bps),
         auto_backup_enabled = COALESCE(?, auto_backup_enabled),
         auto_backup_interval_hours = COALESCE(?, auto_backup_interval_hours),
         updated_at = ?
     WHERE id = ?`
  ).run(
    parsed.data.companyName.trim(),
    parsed.data.legalForm ?? null,
    parsed.data.taxId ?? null,
    parsed.data.address ?? null,
    parsed.data.phone ?? null,
    parsed.data.email ?? null,
    parsed.data.defaultTvaBps ?? null,
    parsed.data.autoBackupEnabled === undefined ? null : parsed.data.autoBackupEnabled ? 1 : 0,
    parsed.data.autoBackupIntervalHours ?? null,
    now,
    companyId
  );
  if (companyId === 'default') {
    db.prepare(
      `UPDATE company_settings
       SET company_name = ?, legal_form = COALESCE(?, legal_form), tax_id = COALESCE(?, tax_id),
           address = COALESCE(?, address), phone = COALESCE(?, phone), email = COALESCE(?, email),
           default_tva_bps = COALESCE(?, default_tva_bps),
           auto_backup_enabled = COALESCE(?, auto_backup_enabled),
           auto_backup_interval_hours = COALESCE(?, auto_backup_interval_hours),
           updated_at = ?
       WHERE id = 'default'`
    ).run(
      parsed.data.companyName.trim(),
      parsed.data.legalForm ?? null,
      parsed.data.taxId ?? null,
      parsed.data.address ?? null,
      parsed.data.phone ?? null,
      parsed.data.email ?? null,
      parsed.data.defaultTvaBps ?? null,
      parsed.data.autoBackupEnabled === undefined ? null : parsed.data.autoBackupEnabled ? 1 : 0,
      parsed.data.autoBackupIntervalHours ?? null,
      now
    );
  }
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'COMPANY_UPDATED', 'company', companyId, 'Mise à jour des informations et paramètres de sauvegarde.', { companyId, sessionId: req.auth?.sessionId });
  res.json({ ok: true });
});

adminRouter.post('/admin/users', requirePermission('admin', 'manage'), (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(100),
    username: z.string().trim().max(40).optional(),
    email: z.string().email(),
    role: z.enum(['ADMIN', 'MANAGER', 'SUPERVISOR', 'ACCOUNTANT', 'EMPLOYEE']),
    title: z.string().min(2).max(80),
    phone: z.string().max(40).optional(),
    password: z.string().min(8, 'Mot de passe de 8 caractères minimum.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Compte invalide.' });
    return;
  }
  const normalizedUsername = normalizeUsername(parsed.data.username);
  if (normalizedUsername && !USERNAME_REGEX.test(normalizedUsername)) {
    res.status(400).json({
      error: "Le nom d'utilisateur doit contenir entre 3 et 40 caractères (lettres, chiffres, point, tiret ou souligné).",
    });
    return;
  }
  const db = getDb();
  const id = `u-${crypto.randomUUID().slice(0, 8)}`;
  const { salt, hash } = hashPassword(parsed.data.password);
  const initials = parsed.data.fullName
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
  const companyId = getActiveCompanyId(req);
  const now = new Date().toISOString();
  try {
    db.prepare(
      `INSERT INTO users (id, email, username, full_name, role, title, phone, avatar_initials, password_salt, password_hash, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(id, parsed.data.email.trim().toLowerCase(), normalizedUsername || null, parsed.data.fullName.trim(), parsed.data.role, parsed.data.title.trim(), parsed.data.phone || '', initials, salt, hash, now);
    db.prepare(
      `INSERT OR IGNORE INTO company_memberships (user_id, company_id, role, created_at)
       VALUES (?, ?, ?, ?)`
    ).run(id, companyId, parsed.data.role, now);
  } catch {
    res.status(409).json({ error: "Un compte existe déjà avec cette adresse e-mail ou ce nom d'utilisateur." });
    return;
  }
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'USER_CREATED', 'user', id, `Création du compte ${parsed.data.fullName.trim()} (${parsed.data.role}).`, { companyId, sessionId: req.auth?.sessionId });
  res.status(201).json({ id });
});

adminRouter.patch('/admin/users/:id', requirePermission('admin', 'manage'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    fullName: z.string().min(2, 'Nom complet de 2 caractères minimum.').max(100),
    username: z.string().trim().max(40).optional(),
    email: z.string().email('Adresse e-mail invalide.'),
    role: z.enum(['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'ACCOUNTANT', 'EMPLOYEE']),
    title: z.string().min(2, 'Fonction de 2 caractères minimum.').max(80),
    phone: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Informations de compte invalides.' });
    return;
  }

  const hasUsernameField = Object.prototype.hasOwnProperty.call(req.body || {}, 'username');
  const normalizedUsername = hasUsernameField ? normalizeUsername(parsed.data.username) : undefined;
  if (normalizedUsername && !USERNAME_REGEX.test(normalizedUsername)) {
    res.status(400).json({
      error: "Le nom d'utilisateur doit contenir entre 3 et 40 caractères (lettres, chiffres, point, tiret ou souligné).",
    });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const target = db
    .prepare(
      `SELECT u.*
       FROM users u
       JOIN company_memberships m ON m.user_id = u.id
       WHERE u.id = ? AND m.company_id = ?`
    )
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!target) {
    res.status(404).json({ error: 'Utilisateur introuvable dans cette société.' });
    return;
  }
  const targetRole = String(target.role);
  const actorRole = req.auth!.user.role;
  if (targetRole === 'OWNER' && actorRole !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut modifier son propre compte.' });
    return;
  }
  if (parsed.data.role === 'OWNER' && actorRole !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut attribuer le rôle Propriétaire.' });
    return;
  }
  if (targetRole === 'OWNER' && parsed.data.role !== 'OWNER') {
    res.status(400).json({ error: 'Le rôle du compte Propriétaire principal ne peut pas être rétrogradé.' });
    return;
  }

  const nextEmail = parsed.data.email.trim().toLowerCase();
  const duplicate = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(nextEmail, id);
  if (duplicate) {
    res.status(409).json({ error: 'Un autre compte utilise déjà cette adresse e-mail.' });
    return;
  }

  if (normalizedUsername) {
    const dupUsername = db
      .prepare("SELECT id FROM users WHERE username IS NOT NULL AND username != '' AND LOWER(username) = ? AND id != ?")
      .get(normalizedUsername, id);
    if (dupUsername) {
      res.status(409).json({ error: "Un autre compte utilise déjà ce nom d'utilisateur." });
      return;
    }
  }

  const nextUsername = hasUsernameField
    ? (normalizedUsername || null)
    : (target.username ? String(target.username) : null);
  const nextName = parsed.data.fullName.trim();
  const nextTitle = parsed.data.title.trim();
  const nextPhone = (parsed.data.phone ?? String(target.phone || '')).trim();
  const initials = nextName
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'RV';

  db.prepare(
    `UPDATE users
     SET full_name = ?, username = ?, email = ?, role = ?, title = ?, phone = ?, avatar_initials = ?
     WHERE id = ?`
  ).run(nextName, nextUsername, nextEmail, parsed.data.role, nextTitle, nextPhone, initials, id);

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'USER_UPDATED',
    'user',
    id,
    `Modification du compte ${nextName} (${parsed.data.role}).`,
    { companyId, sessionId: req.auth?.sessionId }
  );
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapUserRow(updated));
});

adminRouter.patch('/admin/users/:id/toggle', requirePermission('admin', 'manage'), (req, res) => {
  const id = String(req.params.id);
  if (id === req.auth!.user.id) {
    res.status(400).json({ error: 'Vous ne pouvez pas désactiver votre propre compte.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const user = db
    .prepare(
      `SELECT u.role, u.is_active, u.full_name
       FROM users u
       JOIN company_memberships m ON m.user_id = u.id
       WHERE u.id = ? AND m.company_id = ?`
    )
    .get(id, companyId) as { role: string; is_active: number; full_name: string } | undefined;
  if (!user) {
    res.status(404).json({ error: 'Utilisateur introuvable dans cette société.' });
    return;
  }
  if (user.role === 'OWNER' && req.auth!.user.role !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut gérer son propre compte.' });
    return;
  }
  const nextActive = Number(user.is_active) === 1 ? 0 : 1;
  db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(nextActive, id);
  if (nextActive === 0) {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(new Date().toISOString(), id);
  }
  logAudit(req.auth!.user.fullName, req.auth!.user.role, nextActive ? 'USER_ACTIVATED' : 'USER_DISABLED', 'user', id, `${nextActive ? 'Réactivation' : 'Désactivation'} de ${user.full_name}.`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ ok: true, isActive: Boolean(nextActive) });
});

adminRouter.post('/admin/users/:id/reset-password', requirePermission('admin', 'manage'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    newPassword: z.string().min(8, 'Le mot de passe doit contenir au moins 8 caractères.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mot de passe invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const target = db
    .prepare(
      `SELECT u.id, u.role, u.full_name
       FROM users u
       JOIN company_memberships m ON m.user_id = u.id
       WHERE u.id = ? AND m.company_id = ?`
    )
    .get(id, companyId) as { id: string; role: string; full_name: string } | undefined;
  if (!target) {
    res.status(404).json({ error: 'Utilisateur introuvable dans cette société.' });
    return;
  }
  if (target.role === 'OWNER' && req.auth!.user.role !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut réinitialiser son propre mot de passe.' });
    return;
  }
  const { salt, hash } = hashPassword(parsed.data.newPassword);
  db.prepare('UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?').run(salt, hash, id);
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(new Date().toISOString(), id);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'USER_PASSWORD_RESET', 'user', id, `Réinitialisation sécurisée du mot de passe de ${target.full_name} et révocation de ses sessions.`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ ok: true });
});

adminRouter.delete('/admin/users/:id', requirePermission('admin', 'manage'), (req, res) => {
  const id = String(req.params.id);
  if (id === req.auth!.user.id) {
    res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const user = db
    .prepare(
      `SELECT u.id, u.role, u.full_name
       FROM users u
       JOIN company_memberships m ON m.user_id = u.id
       WHERE u.id = ? AND m.company_id = ?`
    )
    .get(id, companyId) as { id: string; role: string; full_name: string } | undefined;
  if (!user) {
    res.status(404).json({ error: 'Utilisateur introuvable dans cette société.' });
    return;
  }
  if (user.role === 'OWNER') {
    res.status(403).json({ error: 'Le compte Propriétaire ne peut pas être supprimé.' });
    return;
  }
  const otherMemberships = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM company_memberships WHERE user_id = ? AND company_id != ?').get(id, companyId) as { cnt: number }).cnt
  );
  if (otherMemberships > 0 && req.auth!.user.role !== 'OWNER') {
    res.status(409).json({
      error: `Impossible de supprimer « ${user.full_name} » : ce compte est rattaché à d’autres sociétés.`,
    });
    return;
  }
  const projCount = Number((db.prepare('SELECT COUNT(*) AS cnt FROM projects WHERE manager_id = ? AND company_id = ?').get(id, companyId) as { cnt: number }).cnt);
  const taskCount = Number((db.prepare('SELECT COUNT(*) AS cnt FROM tasks WHERE assignee_id = ? AND company_id = ?').get(id, companyId) as { cnt: number }).cnt);
  if (projCount > 0 || taskCount > 0) {
    res.status(409).json({
      error: `Impossible de supprimer « ${user.full_name} » : affecté à des chantiers ou tâches. Suspendez plutôt ce compte pour préserver l’historique.`,
    });
    return;
  }
  db.prepare('DELETE FROM company_memberships WHERE user_id = ? AND company_id = ?').run(id, companyId);
  if (otherMemberships === 0) {
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'USER_DELETED', 'user', id, `Suppression du compte ${user.full_name}.`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});

// --- BACKUPS & RESTORE (Real SQLite online backup + uploaded files + integrity verification) ---
// Global database snapshots include all companies; restrict strictly to OWNER role.
function requireOwnerForGlobalBackup(req: Parameters<Parameters<typeof adminRouter.post>[1]>[0], res: Parameters<Parameters<typeof adminRouter.post>[1]>[1]): boolean {
  if (req.auth?.user.role !== 'OWNER') {
    res.status(403).json({
      error: 'Accès refusé : les sauvegardes globales de la base de données sont réservées au Propriétaire.',
    });
    return false;
  }
  return true;
}

adminRouter.post('/admin/backups', requirePermission('admin', 'manage'), async (req, res) => {
  if (!requireOwnerForGlobalBackup(req, res)) return;
  const companyId = getActiveCompanyId(req);
  try {
    const entry = await createDatabaseBackup('erp');
    logAudit(
      req.auth!.user.fullName,
      req.auth!.user.role,
      'BACKUP_CREATED',
      'backup',
      entry.fileName,
      `Sauvegarde créée (${entry.sizeBytes} octets, ${entry.uploadedFileCount} fichier(s) joint(s)).`,
      { companyId, sessionId: req.auth?.sessionId }
    );
    res.status(201).json(entry);
  } catch (err) {
    console.error('[REVÊTEMENT] Erreur sauvegarde:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible de créer la sauvegarde pour le moment.' });
  }
});

adminRouter.post('/admin/backups/:fileName/verify', requirePermission('admin', 'manage'), (req, res) => {
  if (!requireOwnerForGlobalBackup(req, res)) return;
  try {
    const result = verifyBackupIntegrity(String(req.params.fileName));
    res.json(result);
  } catch (err) {
    console.error('[REVÊTEMENT] Erreur vérification sauvegarde:', err instanceof Error ? err.message : err);
    res.status(404).json({ error: 'Sauvegarde introuvable ou illisible.' });
  }
});

adminRouter.post('/admin/backups/:fileName/test-restore', requirePermission('admin', 'manage'), (req, res) => {
  if (!requireOwnerForGlobalBackup(req, res)) return;
  const companyId = getActiveCompanyId(req);
  try {
    const result = testRestoreToTemp(String(req.params.fileName));
    logAudit(
      req.auth!.user.fullName,
      req.auth!.user.role,
      'BACKUP_RESTORE_TESTED',
      'backup',
      result.fileName,
      result.restorable
        ? `Test de restauration à blanc réussi (${result.tableCount} tables, ${result.foreignKeyViolations} erreur FK).`
        : `Test de restauration à blanc en échec (${result.foreignKeyViolations} erreur FK, ${result.missingOrCorruptFiles.length} fichier(s) manquant(s)).`,
      { companyId, sessionId: req.auth?.sessionId }
    );
    res.json(result);
  } catch (err) {
    console.error('[REVÊTEMENT] Erreur test de restauration:', err instanceof Error ? err.message : err);
    res.status(404).json({ error: 'Sauvegarde introuvable ou impossible à tester.' });
  }
});

adminRouter.get('/admin/backups/:fileName/download', requirePermission('admin', 'manage'), (req, res) => {
  if (!requireOwnerForGlobalBackup(req, res)) return;
  const companyId = getActiveCompanyId(req);
  const safeName = path.basename(String(req.params.fileName));
  const fullPath = path.resolve(BACKUP_DIR, safeName);
  if (!fullPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Sauvegarde introuvable.' });
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(safeName)}"`);
  fs.createReadStream(fullPath).pipe(res);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'BACKUP_DOWNLOADED', 'backup', safeName, `Téléchargement de la sauvegarde ${safeName}.`, { companyId, sessionId: req.auth?.sessionId });
});

adminRouter.post('/admin/backups/:fileName/restore', requirePermission('admin', 'manage'), async (req, res) => {
  if (!requireOwnerForGlobalBackup(req, res)) return;
  const companyId = getActiveCompanyId(req);
  try {
    const result = await restoreFromBackup(String(req.params.fileName));
    logAudit(
      req.auth!.user.fullName,
      req.auth!.user.role,
      'BACKUP_RESTORED',
      'backup',
      result.restoredFrom,
      `Restauration vérifiée (${result.tableCount} tables, ${result.restoredFiles} fichier(s), instantané de sécurité : ${result.safetyBackup}).`,
      { companyId, sessionId: req.auth?.sessionId }
    );
    res.json(result);
  } catch (err) {
    console.error('[REVÊTEMENT] Erreur restauration:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'La restauration de cette sauvegarde a échoué. Vérifiez son intégrité et réessayez.' });
  }
});

adminRouter.delete('/admin/backups/:fileName', requirePermission('admin', 'manage'), (req, res) => {
  if (!requireOwnerForGlobalBackup(req, res)) return;
  const companyId = getActiveCompanyId(req);
  try {
    const result = deleteBackup(String(req.params.fileName));
    logAudit(req.auth!.user.fullName, req.auth!.user.role, 'BACKUP_DELETED', 'backup', result.fileName, `Suppression de la sauvegarde ${result.fileName}.`, { companyId, sessionId: req.auth?.sessionId });
    res.json(result);
  } catch (err) {
    const raw = err instanceof Error ? err.message : '';
    console.error('[REVÊTEMENT] Erreur suppression sauvegarde:', raw || err);
    if (raw.includes('dernière')) {
      res.status(409).json({ error: 'Impossible de supprimer la dernière sauvegarde valide.' });
      return;
    }
    res.status(404).json({ error: 'Sauvegarde introuvable.' });
  }
});

// --- COMMERCIAL FRENCH GUIDES (internal engineering docs stay separated in /docs) ---
adminRouter.get('/admin/docs', requirePermission('admin', 'view'), (_req, res) => {
  res.json(
    BUSINESS_GUIDES.map((g) => ({
      id: g.id,
      title: g.title,
      subtitle: g.subtitle,
      audience: g.audience,
      updatedAt: g.updatedAt,
    }))
  );
});

adminRouter.get('/admin/docs/:id', requirePermission('admin', 'view'), (req, res) => {
  const guide = BUSINESS_GUIDES.find((g) => g.id === req.params.id);
  if (!guide) {
    res.status(404).json({ error: 'Guide introuvable.' });
    return;
  }
  res.json(guide);
});

// --- NON-SECRET SYSTEM HEALTH STATUS (OWNER / ADMIN only) ---
adminRouter.get('/admin/diagnostics', requirePermission('admin', 'view'), (_req, res) => {
  const db = getDb();
  const dbFilePath = path.join(DATA_DIR, 'revetement.sqlite');
  let dbSizeBytes = 0;
  try {
    if (fs.existsSync(dbFilePath)) dbSizeBytes = fs.statSync(dbFilePath).size;
  } catch {
    dbSizeBytes = 0;
  }
  let uploadCount = 0;
  let uploadSizeBytes = 0;
  try {
    if (fs.existsSync(UPLOAD_DIR)) {
      for (const name of fs.readdirSync(UPLOAD_DIR)) {
        const full = path.join(UPLOAD_DIR, name);
        try {
          const st = fs.statSync(full);
          if (st.isFile()) {
            uploadCount += 1;
            uploadSizeBytes += st.size;
          }
        } catch {
          // ignore transient file
        }
      }
    }
  } catch {
    uploadCount = 0;
  }
  const latestBackup = db
    .prepare('SELECT file_name, size_bytes, created_at FROM backup_records ORDER BY created_at DESC LIMIT 1')
    .get() as { file_name: string; size_bytes: number; created_at: string } | undefined;
  const backupCount = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM backup_records').get() as { cnt: number }).cnt
  );
  const activeSessionsCount = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM sessions WHERE revoked_at IS NULL').get() as { cnt: number }).cnt
  );
  const company = db
    .prepare('SELECT auto_backup_enabled, auto_backup_interval_hours FROM company_settings WHERE id = ?')
    .get('default') as { auto_backup_enabled: number; auto_backup_interval_hours: number } | undefined;

  res.json({
    status: 'ok',
    uptimeSeconds: Math.round(process.uptime()),
    dbSizeBytes,
    uploadCount,
    uploadSizeBytes,
    backupCount,
    latestBackup: latestBackup
      ? {
          fileName: String(latestBackup.file_name),
          sizeBytes: Number(latestBackup.size_bytes),
          createdAt: String(latestBackup.created_at),
        }
      : null,
    autoBackupEnabled: Number(company?.auto_backup_enabled ?? 1) === 1,
    autoBackupIntervalHours: Number(company?.auto_backup_interval_hours ?? 24),
    activeSessionsCount,
    timestamp: new Date().toISOString(),
  });
});

// --- DETERMINISTIC ENTERPRISE CONSISTENCY & PRE-AUDIT CHECK (Zero AI required) ---
adminRouter.get('/admin/consistency-check', requirePermission('admin', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const today = new Date().toISOString().slice(0, 10);
  const in30Days = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  type CheckSeverity = 'CRITICAL' | 'WARNING' | 'OK';
  interface ConsistencyCheckItem {
    id: string;
    category: string;
    title: string;
    severity: CheckSeverity;
    count: number;
    detail: string;
  }

  const checks: ConsistencyCheckItem[] = [];

  // 1. Unbalanced SCF journal entries
  const unbalancedEntries = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM journal_entries
       WHERE company_id = ? AND status != 'REVERSED' AND total_debit_minor != total_credit_minor`
    )
    .get(companyId) as { cnt: number };
  const unbalancedCount = Number(unbalancedEntries?.cnt || 0);
  checks.push({
    id: 'scf-balance',
    category: 'Comptabilité SCF',
    title: 'Équilibre débit / crédit des écritures',
    severity: unbalancedCount > 0 ? 'CRITICAL' : 'OK',
    count: unbalancedCount,
    detail:
      unbalancedCount > 0
        ? `${unbalancedCount} écriture(s) déséquilibrée(s) détectée(s) dans cette société.`
        : 'Toutes les écritures actives respectent la partie double.',
  });

  // 2. Negative stock balances
  const negStock = db
    .prepare('SELECT COUNT(*) AS cnt FROM stock_products WHERE company_id = ? AND available_qty < 0')
    .get(companyId) as { cnt: number };
  const negStockCount = Number(negStock?.cnt || 0);
  checks.push({
    id: 'stock-negative',
    category: 'Stocks',
    title: 'Produits en stock négatif',
    severity: negStockCount > 0 ? 'WARNING' : 'OK',
    count: negStockCount,
    detail:
      negStockCount > 0
        ? `${negStockCount} référence(s) présentent une quantité négative à régulariser.`
        : 'Aucun solde de stock négatif.',
  });

  // 3. Overdue unpaid invoices
  const overdueInv = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM invoices
       WHERE company_id = ? AND type = 'INVOICE' AND status != 'CANCELLED'
         AND paid_minor < total_ttc_minor AND due_date < ?`
    )
    .get(companyId, today) as { cnt: number };
  const overdueCount = Number(overdueInv?.cnt || 0);
  checks.push({
    id: 'invoices-overdue',
    category: 'Trésorerie',
    title: 'Factures clients échues non soldées',
    severity: overdueCount > 0 ? 'WARNING' : 'OK',
    count: overdueCount,
    detail:
      overdueCount > 0
        ? `${overdueCount} facture(s) ont dépassé leur échéance et nécessitent une relance.`
        : 'Aucune facture échue en retard de règlement.',
  });

  // 4. Algerian DGI cash TVA deductibility threshold check on supplier payments (> 1,000,000 DZD)
  const companyRow = db
    .prepare('SELECT currency, nif, rc_number FROM companies WHERE id = ?')
    .get(companyId) as { currency?: string; nif?: string; rc_number?: string } | undefined;
  const isDzd = (companyRow?.currency || 'DZD').toUpperCase() === 'DZD';
  const cashLimitRow = isDzd
    ? (db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM expenses
           WHERE company_id = ? AND amount_ttc_minor > ? AND status = 'APPROVED'`
        )
        .get(companyId, ALGERIA_CASH_TVA_THRESHOLD_MINOR) as { cnt: number })
    : { cnt: 0 };
  const largeExpenseCount = Number(cashLimitRow?.cnt || 0);
  checks.push({
    id: 'dz-g50-cash-review',
    category: 'Fiscalité DZ / G50',
    title: 'Dépenses > 1 000 000 DA (contrôle mode de règlement)',
    severity: largeExpenseCount > 0 ? 'WARNING' : 'OK',
    count: largeExpenseCount,
    detail:
      largeExpenseCount > 0
        ? `${largeExpenseCount} dépense(s) approuvée(s) dépassent 1 000 000 DA TTC : vérifiez la traçabilité bancaire pour conserver le droit à déduction TVA.`
        : isDzd
        ? 'Aucune dépense approuvée ne dépasse le seuil de vigilance espèces de 1 000 000 DA.'
        : 'Contrôle seuil espèces DZD non applicable pour la devise active.',
  });

  // 5. Missing fiscal identity (NIF / RC)
  const missingFiscal = !String(companyRow?.nif || '').trim() || !String(companyRow?.rc_number || '').trim();
  checks.push({
    id: 'company-fiscal-id',
    category: 'Conformité',
    title: 'Identifiants fiscaux de la société (NIF & RC)',
    severity: missingFiscal ? 'WARNING' : 'OK',
    count: missingFiscal ? 1 : 0,
    detail: missingFiscal
      ? 'Complétez le NIF et le RC dans Administration → Configuration pour des factures conformes.'
      : 'NIF et RC renseignés.',
  });

  // 6. Expiring employee contracts within 30 days
  const expEmpContracts = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM employees
       WHERE company_id = ? AND status = 'ACTIVE' AND contract_end_date IS NOT NULL
         AND contract_end_date != '' AND contract_end_date <= ?`
    )
    .get(companyId, in30Days) as { cnt: number };
  const expEmpCount = Number(expEmpContracts?.cnt || 0);
  checks.push({
    id: 'hr-contract-expiry',
    category: 'Ressources humaines',
    title: 'Contrats collaborateurs arrivant à échéance (30 j)',
    severity: expEmpCount > 0 ? 'WARNING' : 'OK',
    count: expEmpCount,
    detail:
      expEmpCount > 0
        ? `${expEmpCount} contrat(s) salarié arrivent à échéance sous 30 jours ou sont dépassés.`
        : 'Aucun contrat collaborateur proche de l’échéance.',
  });

  // 7. Backup recency (> 7 days or missing)
  const latestBackup = db
    .prepare('SELECT created_at FROM backup_records ORDER BY created_at DESC LIMIT 1')
    .get() as { created_at?: string } | undefined;
  const backupAgeDays = latestBackup?.created_at
    ? Math.floor((Date.now() - Date.parse(latestBackup.created_at)) / 86_400_000)
    : null;
  const backupStale = backupAgeDays === null || backupAgeDays > 7;
  checks.push({
    id: 'backup-recency',
    category: 'Continuité',
    title: 'Fraîcheur des sauvegardes locales',
    severity: backupAgeDays === null ? 'CRITICAL' : backupStale ? 'WARNING' : 'OK',
    count: backupAgeDays === null ? 0 : backupAgeDays,
    detail:
      backupAgeDays === null
        ? 'Aucune sauvegarde trouvée : créez immédiatement une sauvegarde complète.'
        : backupStale
        ? `Dernière sauvegarde effectuée il y a ${backupAgeDays} jour(s). Planifiez une sauvegarde récente.`
        : `Dernière sauvegarde récente (${backupAgeDays} jour(s)).`,
  });

  const criticalCount = checks.filter((c) => c.severity === 'CRITICAL').length;
  const warningCount = checks.filter((c) => c.severity === 'WARNING').length;

  res.json({
    companyId,
    checkedAt: new Date().toISOString(),
    overallStatus: criticalCount > 0 ? 'CRITICAL' : warningCount > 0 ? 'WARNING' : 'OK',
    summary: {
      totalChecks: checks.length,
      okCount: checks.filter((c) => c.severity === 'OK').length,
      warningCount,
      criticalCount,
    },
    checks,
    localizationPacks: LOCALIZATION_PACKS.map((p) => ({
      countryCode: p.countryCode,
      countryName: p.countryName,
      accountingStandard: p.accountingStandard,
      defaultCurrency: p.defaultCurrency,
      status: p.status,
    })),
    constraintClassification: UNIQUE_CONSTRAINT_CLASSIFICATION,
  });
});


