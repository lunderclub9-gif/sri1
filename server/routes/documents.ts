import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, logAudit, UPLOAD_DIR } from '../db';
import { getActiveCompanyId, requireAuth, requirePermission } from '../auth';
import { canAccessDocumentLevel } from '../../src/domain/rbac';
import { runMonitoringChecks } from '../monitor';
import { sanitizeFileName, validateUploadedFileContent } from '../security';

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.csv',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
]);

const LINKED_TYPES = ['PROJECT', 'CUSTOMER', 'ASSET', 'INVOICE', 'EMPLOYEE', 'CONTRACT', 'GENERAL'] as const;
const DOC_CATEGORIES = ['CONTRACT', 'TECHNICAL_SHEET', 'SITE_PHOTO', 'INVOICE_PDF', 'HR_RESTRICTED', 'SAFETY', 'OTHER'] as const;

function extractBase64Payload(data: { contentBase64?: string; base64Data?: string }): string | null {
  const raw = data.contentBase64 ?? data.base64Data;
  if (!raw || typeof raw !== 'string' || raw.trim().length === 0) return null;
  const idx = raw.indexOf(',');
  return idx >= 0 && raw.slice(0, idx).includes(';base64') ? raw.slice(idx + 1) : raw;
}

async function writeFileAtomically(targetPath: string, buffer: Buffer): Promise<void> {
  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
  const baseName = path.basename(targetPath);
  const tmpPath = path.resolve(UPLOAD_DIR, `.${baseName}.${crypto.randomUUID()}.tmp`);
  if (!targetPath.startsWith(UPLOAD_DIR + path.sep) || !tmpPath.startsWith(UPLOAD_DIR + path.sep)) {
    throw new Error('Chemin de fichier hors du répertoire autorisé.');
  }
  try {
    const handle = await fs.promises.open(tmpPath, 'w', 0o600);
    try {
      await handle.writeFile(buffer);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.promises.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.promises.unlink(tmpPath).catch(() => { /* ignore cleanup error */ });
    throw err;
  }
}

function runMonitoringChecksSafely(context: string): void {
  try {
    runMonitoringChecks();
  } catch (err) {
    console.warn(`[REVÊTEMENT] Erreur vérification rappels (${context}):`, err instanceof Error ? err.message : err);
  }
}

function mapDocRow(d: Record<string, unknown>) {
  const id = String(d.id);
  const hasBinary = Boolean(d.stored_path);
  return {
    id,
    title: String(d.title),
    category: String(d.category),
    fileName: String(d.file_name),
    mimeType: String(d.mime_type),
    sizeBytes: Number(d.size_bytes),
    linkedType: String(d.linked_type),
    linkedId: d.linked_id ? String(d.linked_id) : null,
    linkedLabel: d.linked_label ? String(d.linked_label) : null,
    version: Number(d.version),
    uploadedBy: String(d.uploaded_by),
    accessLevel: String(d.access_level),
    isArchived: Number(d.is_archived) === 1,
    isTrashed: Number(d.is_trashed) === 1,
    previewUrl: d.preview_url ? String(d.preview_url) : hasBinary ? `/api/documents/${id}/download` : null,
    expiresAt: d.expires_at ? String(d.expires_at) : null,
    description: String(d.description || ''),
    tags: String(d.tags || ''),
    hasBinary,
    createdAt: String(d.created_at),
    updatedAt: d.updated_at ? String(d.updated_at) : String(d.created_at),
  };
}

documentsRouter.get('/documents', requirePermission('documents', 'view'), (req, res) => {
  const db = getDb();
  const showTrashed = req.query.trashed === 'true' || req.query.isTrashed === 'true';
  const linkedType = typeof req.query.linkedType === 'string' ? req.query.linkedType : '';
  const linkedId = typeof req.query.linkedId === 'string' ? req.query.linkedId : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const expiringOnly = req.query.expiringOnly === 'true';
  const role = req.auth!.user.role;

  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare('SELECT * FROM documents WHERE company_id = ? AND is_trashed = ? ORDER BY COALESCE(updated_at, created_at) DESC')
    .all(companyId, showTrashed ? 1 : 0);

  const todayPlus30 = new Date();
  todayPlus30.setDate(todayPlus30.getDate() + 30);
  const cutoffIso = todayPlus30.toISOString().slice(0, 10);

  const visible = rows.filter((d) => {
    if (!canAccessDocumentLevel(role, String(d.access_level))) return false;
    if (linkedType && linkedType !== 'ALL' && String(d.linked_type) !== linkedType) return false;
    if (linkedId && String(d.linked_id || '') !== linkedId) return false;
    if (expiringOnly) {
      const exp = d.expires_at ? String(d.expires_at) : '';
      if (!exp || exp > cutoffIso) return false;
    }
    if (search) {
      const hay = `${String(d.title)} ${String(d.file_name)} ${String(d.description || '')} ${String(d.tags || '')} ${String(d.linked_label || '')}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  res.json(visible.map(mapDocRow));
});

documentsRouter.post('/documents', requirePermission('documents', 'create'), async (req, res) => {
  const schema = z.object({
    title: z.string().min(2).max(160),
    clientDocumentId: z.string().regex(/^doc-mobile-[0-9a-fA-F-]{36}$/).optional(),
    category: z.enum(DOC_CATEGORIES),
    fileName: z.string().min(3).max(160),
    mimeType: z.string().max(120).optional(),
    contentBase64: z.string().max(14_000_000).optional(),
    base64Data: z.string().max(14_000_000).optional(), // Legacy alias for compatibility
    linkedType: z.enum(LINKED_TYPES).default('GENERAL'),
    linkedId: z.string().nullable().optional(),
    linkedLabel: z.string().max(140).nullable().optional(),
    accessLevel: z.enum(['COMPANY', 'MANAGEMENT', 'RESTRICTED_HR']).default('COMPANY'),
    expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    description: z.string().max(800).optional(),
    tags: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Fichier invalide.' });
    return;
  }

  const cleanBase64 = extractBase64Payload(parsed.data);
  if (!cleanBase64) {
    res.status(400).json({ error: 'Contenu du fichier manquant (contentBase64 requis).' });
    return;
  }

  const ext = path.extname(parsed.data.fileName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.status(400).json({ error: `Type de fichier non autorisé (${ext || 'inconnu'}).` });
    return;
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  const contentCheck = validateUploadedFileContent(ext, buffer);
  if (!contentCheck.valid) {
    res.status(400).json({ error: contentCheck.error || 'Contenu de fichier non valide.' });
    return;
  }

  const accessLevel = parsed.data.category === 'HR_RESTRICTED' ? 'RESTRICTED_HR' : parsed.data.accessLevel;
  if (!canAccessDocumentLevel(req.auth!.user.role, accessLevel)) {
    res.status(403).json({ error: 'Vous n’avez pas l’autorisation de créer ce niveau de document.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const requestedDocumentId = parsed.data.clientDocumentId;
  if (requestedDocumentId) {
    const existing = db.prepare('SELECT id, company_id, uploaded_by, size_bytes, mime_type FROM documents WHERE id = ?')
      .get(requestedDocumentId) as Record<string, unknown> | undefined;
    if (existing) {
      if (String(existing.company_id) !== companyId || String(existing.uploaded_by) !== req.auth!.user.fullName) {
        res.status(409).json({ error: 'Identifiant de téléversement déjà utilisé.' });
        return;
      }
      res.status(200).json({
        id: String(existing.id),
        sizeBytes: Number(existing.size_bytes),
        mimeType: String(existing.mime_type),
        duplicate: true
      });
      return;
    }
  }

  const id = requestedDocumentId || `doc-${crypto.randomUUID().slice(0, 8)}`;
  const safeStoredName = `${id}_v1${ext}`;
  const targetPath = path.resolve(UPLOAD_DIR, safeStoredName);
  if (!targetPath.startsWith(UPLOAD_DIR + path.sep)) {
    res.status(400).json({ error: 'Chemin de fichier invalide.' });
    return;
  }

  try {
    await writeFileAtomically(targetPath, buffer);
  } catch (err) {
    console.error('[REVÊTEMENT] Erreur écriture document:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible d’enregistrer le fichier sur le serveur.' });
    return;
  }

  const resolvedMime = contentCheck.detectedMimeType || parsed.data.mimeType || 'application/octet-stream';
  const isImage = resolvedMime.startsWith('image/');
  const now = new Date().toISOString();

  try {
    db.prepare(
      `INSERT INTO documents (id, company_id, title, category, file_name, stored_path, mime_type, size_bytes, linked_type, linked_id, linked_label, version, uploaded_by, access_level, is_archived, is_trashed, preview_url, expires_at, description, tags, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      companyId,
      parsed.data.title.trim(),
      parsed.data.category,
      sanitizeFileName(parsed.data.fileName),
      safeStoredName,
      resolvedMime,
      buffer.length,
      parsed.data.linkedType,
      parsed.data.linkedId || null,
      parsed.data.linkedLabel || null,
      req.auth!.user.fullName,
      accessLevel,
      isImage ? `/api/documents/${id}/download` : null,
      parsed.data.expiresAt || null,
      parsed.data.description?.trim() || '',
      parsed.data.tags?.trim() || '',
      now,
      now
    );
  } catch (err) {
    await fs.promises.unlink(targetPath).catch(() => { /* ignore cleanup error */ });
    console.error('[REVÊTEMENT] Erreur enregistrement métadonnées document:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible d’enregistrer le document dans la base de données.' });
    return;
  }

  try {
    logAudit(req.auth!.user.fullName, req.auth!.user.role, 'DOCUMENT_UPLOADED', 'document', id, `Téléversement « ${parsed.data.title.trim()} » (${buffer.length} o).`, { companyId, sessionId: req.auth?.sessionId });
  } catch (err) {
    console.warn('[REVÊTEMENT] Erreur journalisation upload:', err instanceof Error ? err.message : err);
  }
  runMonitoringChecksSafely('upload');
  res.status(201).json({ id, sizeBytes: buffer.length, mimeType: resolvedMime });
});

documentsRouter.patch('/documents/:id', requirePermission('documents', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    title: z.string().trim().min(2).max(160).optional(),
    category: z.enum(DOC_CATEGORIES).optional(),
    linkedType: z.enum(LINKED_TYPES).optional(),
    linkedId: z.string().nullable().optional(),
    linkedLabel: z.string().max(140).nullable().optional(),
    accessLevel: z.enum(['COMPANY', 'MANAGEMENT', 'RESTRICTED_HR']).optional(),
    expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    description: z.string().max(800).optional(),
    tags: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Métadonnées invalides.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT * FROM documents WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  if (!canAccessDocumentLevel(req.auth!.user.role, String(existing.access_level))) {
    res.status(403).json({ error: 'Accès non autorisé à ce document.' });
    return;
  }

  const d = parsed.data;
  const nextCategory = d.category ?? String(existing.category);
  const nextAccessLevel = nextCategory === 'HR_RESTRICTED' ? 'RESTRICTED_HR' : (d.accessLevel ?? String(existing.access_level));
  if (!canAccessDocumentLevel(req.auth!.user.role, nextAccessLevel)) {
    res.status(403).json({ error: 'Vous n’avez pas l’autorisation d’appliquer ce niveau d’accès.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE documents
     SET title = ?, category = ?, linked_type = ?, linked_id = ?, linked_label = ?, access_level = ?, expires_at = ?, description = ?, tags = ?, updated_at = ?
     WHERE id = ? AND company_id = ?`
  ).run(
    d.title ?? String(existing.title),
    nextCategory,
    d.linkedType ?? String(existing.linked_type),
    d.linkedId === undefined ? (existing.linked_id ? String(existing.linked_id) : null) : d.linkedId,
    d.linkedLabel === undefined ? (existing.linked_label ? String(existing.linked_label) : null) : d.linkedLabel,
    nextAccessLevel,
    d.expiresAt === undefined ? (existing.expires_at ? String(existing.expires_at) : null) : d.expiresAt,
    d.description !== undefined ? d.description.trim() : String(existing.description || ''),
    d.tags !== undefined ? d.tags.trim() : String(existing.tags || ''),
    now,
    id,
    companyId
  );

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'DOCUMENT_UPDATED', 'document', id, `Mise à jour des métadonnées de « ${d.title ?? String(existing.title)} ».`, { companyId, sessionId: req.auth?.sessionId });
  runMonitoringChecksSafely('update');
  res.json({ ok: true, id });
});

documentsRouter.post('/documents/:id/replace', requirePermission('documents', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    fileName: z.string().min(3).max(160),
    mimeType: z.string().max(120).optional(),
    contentBase64: z.string().max(14_000_000).optional(),
    base64Data: z.string().max(14_000_000).optional(), // Legacy alias for compatibility
    changeNote: z.string().max(300).optional(),
    expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Fichier de remplacement invalide.' });
    return;
  }

  const cleanBase64 = extractBase64Payload(parsed.data);
  if (!cleanBase64) {
    res.status(400).json({ error: 'Contenu du fichier manquant (contentBase64 requis).' });
    return;
  }

  const ext = path.extname(parsed.data.fileName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.status(400).json({ error: `Type de fichier non autorisé (${ext || 'inconnu'}).` });
    return;
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  const contentCheck = validateUploadedFileContent(ext, buffer);
  if (!contentCheck.valid) {
    res.status(400).json({ error: contentCheck.error || 'Contenu de fichier non valide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT * FROM documents WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  if (!canAccessDocumentLevel(req.auth!.user.role, String(existing.access_level))) {
    res.status(403).json({ error: 'Accès non autorisé à ce document.' });
    return;
  }

  const prevVersion = Number(existing.version);
  const nextVersion = prevVersion + 1;
  const safeStoredName = `${id}_v${nextVersion}_${Date.now()}${ext}`;
  const targetPath = path.resolve(UPLOAD_DIR, safeStoredName);
  if (!targetPath.startsWith(UPLOAD_DIR + path.sep)) {
    res.status(400).json({ error: 'Chemin de fichier invalide.' });
    return;
  }

  try {
    await writeFileAtomically(targetPath, buffer);
  } catch (err) {
    console.error('[REVÊTEMENT] Erreur écriture remplacement document:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible d’enregistrer la nouvelle version du fichier.' });
    return;
  }

  const now = new Date().toISOString();
  const resolvedMime = contentCheck.detectedMimeType || parsed.data.mimeType || 'application/octet-stream';
  const isImage = resolvedMime.startsWith('image/');

  db.exec('BEGIN IMMEDIATE;');
  try {
    // Preserve previous version in immutable history
    db.prepare(
      `INSERT INTO document_versions (id, document_id, version, file_name, stored_path, mime_type, size_bytes, uploaded_by, change_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `dv-${crypto.randomUUID().slice(0, 8)}`,
      id,
      prevVersion,
      String(existing.file_name),
      existing.stored_path ? String(existing.stored_path) : null,
      String(existing.mime_type),
      Number(existing.size_bytes),
      String(existing.uploaded_by),
      parsed.data.changeNote?.trim() || `Version archivée lors du remplacement vers v${nextVersion}`,
      String(existing.updated_at || existing.created_at)
    );

    db.prepare(
      `UPDATE documents
       SET file_name = ?, stored_path = ?, mime_type = ?, size_bytes = ?, version = ?, uploaded_by = ?, preview_url = ?, expires_at = ?, updated_at = ?
       WHERE id = ? AND company_id = ?`
    ).run(
      sanitizeFileName(parsed.data.fileName),
      safeStoredName,
      resolvedMime,
      buffer.length,
      nextVersion,
      req.auth!.user.fullName,
      isImage ? `/api/documents/${id}/download` : null,
      parsed.data.expiresAt === undefined ? (existing.expires_at ? String(existing.expires_at) : null) : parsed.data.expiresAt,
      now,
      id,
      companyId
    );
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    await fs.promises.unlink(targetPath).catch(() => { /* ignore */ });
    console.error('[REVÊTEMENT] Erreur remplacement document:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible de remplacer le document pour le moment.' });
    return;
  }

  try {
    logAudit(req.auth!.user.fullName, req.auth!.user.role, 'DOCUMENT_VERSIONED', 'document', id, `Nouvelle version v${nextVersion} pour « ${String(existing.title)} ».`, { companyId, sessionId: req.auth?.sessionId });
  } catch (err) {
    console.warn('[REVÊTEMENT] Erreur journalisation remplacement:', err instanceof Error ? err.message : err);
  }
  runMonitoringChecksSafely('replace');
  res.json({ ok: true, id, version: nextVersion, mimeType: resolvedMime });
});

documentsRouter.get('/documents/:id/versions', requirePermission('documents', 'view'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const doc = db.prepare('SELECT access_level FROM documents WHERE id = ? AND company_id = ?').get(id, companyId) as { access_level: string } | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  if (!canAccessDocumentLevel(req.auth!.user.role, doc.access_level)) {
    res.status(403).json({ error: 'Accès non autorisé à ce document.' });
    return;
  }
  const rows = db.prepare('SELECT * FROM document_versions WHERE document_id = ? ORDER BY version DESC').all(id);
  res.json(
    rows.map((v) => ({
      id: String(v.id),
      documentId: String(v.document_id),
      version: Number(v.version),
      fileName: String(v.file_name),
      mimeType: String(v.mime_type),
      sizeBytes: Number(v.size_bytes),
      uploadedBy: String(v.uploaded_by),
      changeNote: String(v.change_note || ''),
      createdAt: String(v.created_at),
    }))
  );
});

documentsRouter.get('/documents/:id/versions/:versionId/download', requirePermission('documents', 'view'), (req, res) => {
  const id = String(req.params.id);
  const versionId = String(req.params.versionId);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const doc = db.prepare('SELECT access_level FROM documents WHERE id = ? AND company_id = ?').get(id, companyId) as { access_level: string } | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  if (!canAccessDocumentLevel(req.auth!.user.role, doc.access_level)) {
    res.status(403).json({ error: 'Accès non autorisé à ce document.' });
    return;
  }
  const ver = db.prepare('SELECT * FROM document_versions WHERE id = ? AND document_id = ?').get(versionId, id) as
    | Record<string, unknown>
    | undefined;
  if (!ver || !ver.stored_path) {
    res.status(404).json({ error: 'Fichier de version introuvable.' });
    return;
  }
  const safePath = path.resolve(UPLOAD_DIR, path.basename(String(ver.stored_path)));
  if (!safePath.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Fichier absent sur le serveur.' });
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', String(ver.mime_type));
  res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(String(ver.file_name))}"`);
  res.sendFile(safePath);
});

documentsRouter.get('/documents/:id/download', requirePermission('documents', 'view'), (req, res) => {
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND company_id = ?').get(String(req.params.id), companyId) as Record<string, unknown> | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  if (!canAccessDocumentLevel(req.auth!.user.role, String(doc.access_level))) {
    res.status(403).json({ error: 'Accès non autorisé à ce document.' });
    return;
  }
  if (!doc.stored_path) {
    res.status(404).json({ error: 'Aucun fichier binaire associé.' });
    return;
  }
  const safePath = path.resolve(UPLOAD_DIR, path.basename(String(doc.stored_path)));
  if (!safePath.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Fichier introuvable sur le serveur.' });
    return;
  }
  const disposition = req.query.download === '1' ? 'attachment' : 'inline';
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', String(doc.mime_type));
  res.setHeader('Content-Disposition', `${disposition}; filename="${sanitizeFileName(String(doc.file_name))}"`);
  res.sendFile(safePath);
});

documentsRouter.patch('/documents/:id/trash', requirePermission('documents', 'archive'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    isTrashed: z.boolean().optional(),
    trashed: z.boolean().optional(), // Legacy alias
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Requête de corbeille invalide.' });
    return;
  }
  const nextFlag = parsed.data.isTrashed ?? parsed.data.trashed;
  if (nextFlag === undefined) {
    res.status(400).json({ error: 'Champ isTrashed requis.' });
    return;
  }

  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const doc = db.prepare('SELECT id, title, access_level FROM documents WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; title: string; access_level: string }
    | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  if (!canAccessDocumentLevel(req.auth!.user.role, doc.access_level)) {
    res.status(403).json({ error: 'Accès non autorisé à ce document.' });
    return;
  }

  const trashed = nextFlag ? 1 : 0;
  db.prepare('UPDATE documents SET is_trashed = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(trashed, new Date().toISOString(), id, companyId);
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    trashed ? 'DOCUMENT_TRASHED' : 'DOCUMENT_RESTORED',
    'document',
    id,
    trashed ? `Document « ${doc.title} » placé en corbeille récupérable.` : `Document « ${doc.title} » restauré depuis la corbeille.`,
    { companyId, sessionId: req.auth?.sessionId }
  );
  res.json({ ok: true, id, isTrashed: nextFlag });
});

documentsRouter.delete('/documents/:id', requirePermission('documents', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const doc = db.prepare('SELECT id, title, stored_path, access_level, is_trashed FROM documents WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; title: string; stored_path: string | null; access_level: string; is_trashed: number }
    | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  if (!canAccessDocumentLevel(req.auth!.user.role, doc.access_level)) {
    res.status(403).json({ error: 'Accès non autorisé à ce document.' });
    return;
  }
  if (Number(doc.is_trashed) !== 1) {
    res.status(409).json({
      error: 'Sécurité : placez d’abord ce document dans la corbeille avant toute suppression définitive.',
    });
    return;
  }
  // Remove historical version files as well
  const versions = db.prepare('SELECT stored_path FROM document_versions WHERE document_id = ?').all(id) as Array<{ stored_path: string | null }>;
  for (const p of [doc.stored_path, ...versions.map((v) => v.stored_path)]) {
    if (!p) continue;
    const safePath = path.resolve(UPLOAD_DIR, path.basename(String(p)));
    if (safePath.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(safePath)) {
      try { fs.unlinkSync(safePath); } catch { /* ignore */ }
    }
  }
  db.prepare('DELETE FROM documents WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'DOCUMENT_DELETED', 'document', id, `Suppression définitive du document « ${doc.title} ».`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});
