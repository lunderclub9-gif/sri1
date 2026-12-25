import React, { useCallback, useEffect, useState } from 'react';
import {
  Upload,
  Trash2,
  RotateCcw,
  FileText,
  Eye,
  Download,
  Search,
  Pencil,
  RefreshCw,
  History,
  Printer,
  CalendarClock,
  Lock,
  Camera,
} from 'lucide-react';
import { ApiError, apiRequest, downloadAuthorizedFile, fetchAuthorizedBlobUrl } from '../../api/client';
import { hasPermission } from '../../domain/rbac';
import { buildMobileDocumentId, compressedImageToFile, type CompressedImageResult } from '../../services/cameraService';
import { enqueuePendingPhoto, loadOfflineSnapshot } from '../../services/offlineStore';
import type { DocumentRecord, DocumentVersion, RoleKey } from '../../types/domain';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { Button, ConfirmDeleteModal, Field, LoadingRows, Modal, Panel, SectionHeader, StatusText, inputCls } from '../ui/Primitives';

const DOC_CATEGORIES: Array<{ k: 'ALL' | DocumentRecord['category']; l: string }> = [
  { k: 'ALL', l: 'Tous' },
  { k: 'SITE_PHOTO', l: 'Photos' },
  { k: 'TECHNICAL_SHEET', l: 'Fiches techniques' },
  { k: 'SAFETY', l: 'Sécurité' },
  { k: 'CONTRACT', l: 'Contrats' },
  { k: 'INVOICE_PDF', l: 'Factures' },
  { k: 'HR_RESTRICTED', l: 'RH restreint' },
];

const LINK_TYPES: Array<{ k: 'ALL' | DocumentRecord['linkedType']; l: string }> = [
  { k: 'ALL', l: 'Tous les liens' },
  { k: 'PROJECT', l: 'Chantiers' },
  { k: 'CONTRACT', l: 'Contrats' },
  { k: 'ASSET', l: 'Parc & Véhicules' },
  { k: 'EMPLOYEE', l: 'Collaborateurs' },
  { k: 'CUSTOMER', l: 'Clients / Fourn.' },
  { k: 'INVOICE', l: 'Factures' },
  { k: 'GENERAL', l: 'Général' },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Impossible de lire le fichier.'));
    reader.readAsDataURL(file);
  });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function DocumentsModule({ role }: { role: RoleKey }) {
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | DocumentRecord['category']>('ALL');
  const [linkedFilter, setLinkedFilter] = useState<'ALL' | DocumentRecord['linkedType']>('ALL');
  const [search, setSearch] = useState('');
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [previewDoc, setPreviewDoc] = useState<{ doc: DocumentRecord; url: string; mimeType: string } | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentRecord['category']>('SITE_PHOTO');
  const [accessLevel, setAccessLevel] = useState<DocumentRecord['accessLevel']>('COMPANY');
  const [expiresAt, setExpiresAt] = useState('');
  const [tags, setTags] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [capturedMeta, setCapturedMeta] = useState<CompressedImageResult | null>(null);
  const [syncNotice, setSyncNotice] = useState('');

  const [editTarget, setEditTarget] = useState<DocumentRecord | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<DocumentRecord | null>(null);
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [historyTarget, setHistoryTarget] = useState<DocumentRecord | null>(null);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);

  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const canCreate = hasPermission(role, 'documents', 'create');
  const canEdit = hasPermission(role, 'documents', 'edit');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ trashed: String(showTrash) });
      if (linkedFilter !== 'ALL') qs.set('linkedType', linkedFilter);
      if (search.trim()) qs.set('search', search.trim());
      if (expiringOnly) qs.set('expiringOnly', 'true');
      const res = await apiRequest<DocumentRecord[]>(`/api/documents?${qs.toString()}`);
      setDocs(res);
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        const snap = await loadOfflineSnapshot();
        if (snap.documents.length > 0) {
          setDocs(snap.documents as unknown as DocumentRecord[]);
          setSyncNotice('Hors ligne : affichage des métadonnées documentaires en cache. Les nouvelles photos capturées seront mises en file d’attente.');
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Erreur chargement documents.');
    } finally {
      setLoading(false);
    }
  }, [showTrash, linkedFilter, search, expiringOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return () => {
      if (previewDoc?.url) URL.revokeObjectURL(previewDoc.url);
    };
  }, [previewDoc]);

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file && !capturedMeta) {
      setError('Sélectionnez un fichier ou prenez une photo.');
      return;
    }
    setUploading(true);
    setError(null);
    setSyncNotice('');
    const clientDocumentId = buildMobileDocumentId();
    const docTitle = title.trim() || capturedMeta?.fileName || file?.name || 'Photo terrain';
    const docFileName = capturedMeta?.fileName || file?.name || 'photo.jpg';
    const docMimeType = capturedMeta?.mimeType || file?.type || 'application/octet-stream';
    const docAccessLevel = category === 'HR_RESTRICTED' ? 'RESTRICTED_HR' : accessLevel;
    let contentBase64 = '';
    try {
      contentBase64 = capturedMeta ? capturedMeta.contentBase64 : await fileToBase64(file!);
      await apiRequest('/api/documents', {
        method: 'POST',
        body: JSON.stringify({
          clientDocumentId,
          title: docTitle,
          category,
          fileName: docFileName,
          mimeType: docMimeType,
          contentBase64,
          accessLevel: docAccessLevel,
          expiresAt: expiresAt || null,
          tags: tags.trim(),
          description: description.trim(),
        }),
      });
      setUploadOpen(false);
      setTitle('');
      setExpiresAt('');
      setTags('');
      setDescription('');
      setFile(null);
      setCapturedMeta(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError && contentBase64) {
        const sizeBytes = capturedMeta?.sizeBytes || file?.size || Math.floor((contentBase64.length * 3) / 4);
        await enqueuePendingPhoto({
          id: clientDocumentId,
          clientDocumentId,
          title: docTitle,
          category,
          fileName: docFileName,
          mimeType: docMimeType,
          contentBase64,
          sizeBytes,
          originalSizeBytes: capturedMeta?.originalSizeBytes || sizeBytes,
          linkedType: 'GENERAL',
          linkedId: null,
          linkedLabel: 'Archive générale',
          accessLevel: docAccessLevel,
          expiresAt: expiresAt || null,
          tags: tags.trim(),
          description: description.trim(),
          createdAt: new Date().toISOString(),
          attempts: 0,
          errorMessage: null,
          state: 'PENDING',
        });
        window.dispatchEvent(new CustomEvent('rvt:outbox-updated'));
        setUploadOpen(false);
        setTitle('');
        setExpiresAt('');
        setTags('');
        setDescription('');
        setFile(null);
        setCapturedMeta(null);
        setSyncNotice('Hors ligne : photo enregistrée localement — envoi automatique dès le retour de la connexion.');
        return;
      }
      setError(err instanceof Error ? err.message : 'Téléversement refusé.');
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setError(null);
    try {
      await apiRequest(`/api/documents/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTarget.title,
          category: editTarget.category,
          accessLevel: editTarget.category === 'HR_RESTRICTED' ? 'RESTRICTED_HR' : editTarget.accessLevel,
          expiresAt: editTarget.expiresAt || null,
          tags: editTarget.tags || '',
          description: editTarget.description || '',
        }),
      });
      setEditTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur mise à jour document.');
    }
  }

  async function handleReplace(e: React.FormEvent) {
    e.preventDefault();
    if (!replaceTarget || !replaceFile) return;
    setUploading(true);
    setError(null);
    try {
      const contentBase64 = await fileToBase64(replaceFile);
      await apiRequest(`/api/documents/${replaceTarget.id}/replace`, {
        method: 'POST',
        body: JSON.stringify({
          fileName: replaceFile.name,
          mimeType: replaceFile.type || 'application/octet-stream',
          contentBase64,
          changeNote: changeNote.trim() || 'Nouvelle version',
        }),
      });
      setReplaceTarget(null);
      setReplaceFile(null);
      setChangeNote('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur remplacement version.');
    } finally {
      setUploading(false);
    }
  }

  async function openHistory(d: DocumentRecord) {
    setHistoryTarget(d);
    try {
      const list = await apiRequest<DocumentVersion[]>(`/api/documents/${d.id}/versions`);
      setVersions(list);
    } catch {
      setVersions([]);
    }
  }

  async function openPreview(d: DocumentRecord) {
    setError(null);
    if (d.hasBinary) {
      try {
        if (previewDoc?.url) URL.revokeObjectURL(previewDoc.url);
        const { url, mimeType } = await fetchAuthorizedBlobUrl(`/api/documents/${d.id}/download`);
        setPreviewDoc({ doc: d, url, mimeType });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Aperçu non disponible.');
      }
    } else if (d.previewUrl) {
      setPreviewDoc({ doc: d, url: d.previewUrl, mimeType: d.mimeType });
    }
  }

  async function handleTrash(docId: string, isTrashed: boolean) {
    await apiRequest(`/api/documents/${docId}/trash`, {
      method: 'PATCH',
      body: JSON.stringify({ isTrashed }),
    });
    await load();
  }

  async function handlePermanentDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await apiRequest(`/api/documents/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleDownload(d: DocumentRecord) {
    setError(null);
    try {
      await downloadAuthorizedFile(`/api/documents/${d.id}/download?download=1`, d.fileName || d.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur téléchargement.');
    }
  }

  const visibleDocs = docs.filter((d) => categoryFilter === 'ALL' || d.category === categoryFilter);
  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Documents & Archives"
        subtitle="Gestion documentaire avancée : versionnage, dates d’expiration, liaisons métiers, aperçu sécurisé et corbeille récupérable."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setShowTrash((v) => !v)}>
              <Trash2 className="h-3.5 w-3.5" />
              <span>{showTrash ? 'Voir actifs' : 'Corbeille'}</span>
            </Button>
            {canCreate && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setCameraOpen(true)}>
                  <Camera className="h-3.5 w-3.5" />
                  <span>Prendre une photo</span>
                </Button>
                <Button variant="primary" size="sm" onClick={() => setUploadOpen(true)}>
                  <Upload className="h-3.5 w-3.5" />
                  <span>Téléverser</span>
                </Button>
              </>
            )}
          </div>
        }
      />

      {syncNotice && (
        <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-4 py-3 text-xs text-[var(--text-primary)]">
          {syncNotice}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}

      <Panel className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher titre, nom de fichier ou tag…"
              className={`${inputCls} pl-9`}
            />
          </div>
          <select
            value={linkedFilter}
            onChange={(e) => setLinkedFilter(e.target.value as 'ALL' | DocumentRecord['linkedType'])}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)]"
          >
            {LINK_TYPES.map((lt) => (
              <option key={lt.k} value={lt.k}>
                {lt.l}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5 text-xs text-[var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={expiringOnly}
              onChange={(e) => setExpiringOnly(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span>Expiration proche / échue</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-nav)] p-1 w-fit">
          {DOC_CATEGORIES.map((c) => (
            <button
              key={c.k}
              type="button"
              onClick={() => setCategoryFilter(c.k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                categoryFilter === c.k
                  ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {c.l}
            </button>
          ))}
        </div>
      </Panel>

      {loading ? (
        <LoadingRows count={4} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visibleDocs.map((d) => {
            const isExpired = Boolean(d.expiresAt && d.expiresAt < todayIso);
            return (
              <Panel key={d.id} className="overflow-hidden flex flex-col">
                {d.previewUrl && d.mimeType.startsWith('image/') ? (
                  <img
                    src={d.previewUrl}
                    alt={d.title}
                    referrerPolicy="no-referrer"
                    className="h-40 w-full object-cover"
                  />
                ) : (
                  <div className="flex h-36 items-center justify-center bg-[var(--bg-input)] text-[var(--text-muted)]">
                    <FileText className="h-9 w-9" />
                  </div>
                )}
                <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium text-sm text-[var(--text-primary)]">{d.title}</p>
                      {d.accessLevel === 'RESTRICTED_HR' && (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--warning)]" aria-label="Accès RH restreint" />
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] font-mono-tabular">
                      v{d.version} · {formatSize(d.sizeBytes)} · {d.linkedLabel || d.category}
                    </p>
                    {d.description && (
                      <p className="text-xs text-[var(--text-muted)] line-clamp-2">{d.description}</p>
                    )}
                    {d.expiresAt && (
                      <div className="flex items-center gap-1.5 pt-1 text-xs">
                        <CalendarClock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                        <StatusText label={`Expire le ${d.expiresAt}`} tone={isExpired ? 'danger' : 'warning'} />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 pt-2 border-t border-[var(--border-subtle)]">
                    <div className="flex items-center gap-0.5">
                      {(d.hasBinary || d.previewUrl) && (
                        <Button size="sm" variant="ghost" onClick={() => void openPreview(d)} title="Aperçu">
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {d.hasBinary && (
                        <Button size="sm" variant="ghost" onClick={() => void handleDownload(d)} title="Télécharger">
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canEdit && !showTrash && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditTarget(d)} title="Modifier métadonnées">
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setReplaceTarget(d)} title="Nouvelle version">
                            <RefreshCw className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => void openHistory(d)} title="Historique versions">
                        <History className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {hasPermission(role, 'documents', 'archive') && (
                        <Button size="sm" variant="ghost" onClick={() => void handleTrash(d.id, !showTrash)} title={showTrash ? 'Restaurer' : 'Archiver'}>
                          {showTrash ? <RotateCcw className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                        </Button>
                      )}
                      {showTrash && hasPermission(role, 'documents', 'delete') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                          title="Supprimer définitivement"
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget(d);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </Panel>
            );
          })}
          {visibleDocs.length === 0 && (
            <Panel className="md:col-span-2 lg:col-span-3 p-10 text-center text-sm text-[var(--text-secondary)]">
              {showTrash ? 'La corbeille est vide.' : 'Aucun document ne correspond à vos filtres.'}
            </Panel>
          )}
        </div>
      )}

      {/* Upload Modal */}
      <Modal open={uploadOpen} title="Téléverser un document" onClose={() => setUploadOpen(false)}>
        <form onSubmit={handleUpload} className="space-y-4">
          <Field label="Titre du document">
            <input required value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Catégorie">
              <select value={category} onChange={(e) => setCategory(e.target.value as DocumentRecord['category'])} className={inputCls}>
                <option value="SITE_PHOTO">Photo de chantier</option>
                <option value="TECHNICAL_SHEET">Fiche technique</option>
                <option value="SAFETY">Sécurité (FDS)</option>
                <option value="CONTRACT">Contrat</option>
                <option value="INVOICE_PDF">Facture PDF</option>
                <option value="HR_RESTRICTED">RH restreint</option>
                <option value="OTHER">Autre</option>
              </select>
            </Field>
            <Field label="Date d’expiration (optionnel)">
              <input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Confidentialité">
            <select
              value={category === 'HR_RESTRICTED' ? 'RESTRICTED_HR' : accessLevel}
              onChange={(e) => setAccessLevel(e.target.value as DocumentRecord['accessLevel'])}
              disabled={category === 'HR_RESTRICTED'}
              className={inputCls}
            >
              <option value="COMPANY">Entreprise</option>
              <option value="MANAGEMENT">Direction & Managers</option>
              <option value="RESTRICTED_HR">RH restreint</option>
            </select>
          </Field>
          <Field label="Tags (virgule)">
            <input value={tags} onChange={(e) => setTags(e.target.value)} className={inputCls} placeholder="Ex: iso, assurance, chantier" />
          </Field>
          <Field label="Description">
            <input value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Fichier (PDF, Office, images, CSV, TXT) ou capture caméra">
            <div className="space-y-2">
              {capturedMeta ? (
                <div className="flex items-center gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5">
                  <img
                    src={capturedMeta.previewDataUrl}
                    alt="Capture"
                    className="h-14 w-14 rounded-lg object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="font-medium text-[var(--text-primary)] truncate">{capturedMeta.fileName}</p>
                    <p className="text-[var(--text-muted)] font-mono-tabular">
                      {capturedMeta.width}×{capturedMeta.height}px · {formatSize(capturedMeta.sizeBytes)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCapturedMeta(null);
                      setFile(null);
                    }}
                  >
                    Retirer
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods"
                    required={!capturedMeta}
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className={`${inputCls} flex-1 min-w-[200px]`}
                  />
                  <Button type="button" size="sm" variant="secondary" onClick={() => setCameraOpen(true)}>
                    <Camera className="h-3.5 w-3.5" />
                    <span>Caméra</span>
                  </Button>
                </div>
              )}
            </div>
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setUploadOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={uploading}>{uploading ? 'Envoi…' : 'Enregistrer'}</Button>
          </div>
        </form>
      </Modal>

      {/* Edit Metadata Modal */}
      <Modal open={Boolean(editTarget)} title="Modifier les métadonnées" onClose={() => setEditTarget(null)}>
        {editTarget && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <Field label="Titre">
              <input
                required
                value={editTarget.title}
                onChange={(e) => setEditTarget({ ...editTarget, title: e.target.value })}
                className={inputCls}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Catégorie">
                <select
                  value={editTarget.category}
                  onChange={(e) => setEditTarget({ ...editTarget, category: e.target.value as DocumentRecord['category'] })}
                  className={inputCls}
                >
                  <option value="SITE_PHOTO">Photo de chantier</option>
                  <option value="TECHNICAL_SHEET">Fiche technique</option>
                  <option value="SAFETY">Sécurité (FDS)</option>
                  <option value="CONTRACT">Contrat</option>
                  <option value="INVOICE_PDF">Facture PDF</option>
                  <option value="HR_RESTRICTED">RH restreint</option>
                  <option value="OTHER">Autre</option>
                </select>
              </Field>
              <Field label="Date d’expiration">
                <input
                  type="date"
                  value={editTarget.expiresAt || ''}
                  onChange={(e) => setEditTarget({ ...editTarget, expiresAt: e.target.value || null })}
                  className={inputCls}
                />
              </Field>
            </div>
            <Field label="Tags">
              <input
                value={editTarget.tags || ''}
                onChange={(e) => setEditTarget({ ...editTarget, tags: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Description">
              <textarea
                rows={2}
                value={editTarget.description || ''}
                onChange={(e) => setEditTarget({ ...editTarget, description: e.target.value })}
                className={inputCls}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEditTarget(null)}>Annuler</Button>
              <Button type="submit" variant="primary">Enregistrer</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Replace / New Version Modal */}
      <Modal open={Boolean(replaceTarget)} title={`Nouvelle version — ${replaceTarget?.title || ''}`} onClose={() => setReplaceTarget(null)}>
        <form onSubmit={handleReplace} className="space-y-4">
          <Field label="Nouveau fichier (remplacera la version courante en archivant l’ancienne)">
            <input
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods"
              onChange={(e) => setReplaceFile(e.target.files?.[0] || null)}
              className={inputCls}
            />
          </Field>
          <Field label="Note de version">
            <input value={changeNote} onChange={(e) => setChangeNote(e.target.value)} className={inputCls} placeholder="Ex: Version signée définitive" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReplaceTarget(null)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={uploading}>{uploading ? 'Mise à jour…' : 'Publier'}</Button>
          </div>
        </form>
      </Modal>

      {/* Version History Modal */}
      <Modal open={Boolean(historyTarget)} title={`Historique — ${historyTarget?.title || ''}`} onClose={() => setHistoryTarget(null)}>
        <div className="space-y-3">
          {versions.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">Aucune version antérieure archivée (version courante v{historyTarget?.version}).</p>
          ) : (
            versions.map((v) => (
              <div key={v.id} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-primary)]">v{v.version} · {v.fileName}</p>
                  <p className="text-xs text-[var(--text-secondary)]">{v.uploadedBy} · {v.createdAt.slice(0, 10)} · {formatSize(v.sizeBytes)} {v.changeNote ? `· ${v.changeNote}` : ''}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => void downloadAuthorizedFile(`/api/documents/${historyTarget!.id}/versions/${v.id}/download`, v.fileName)}>
                  <Download className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        title={previewDoc?.doc.title || 'Aperçu'}
        onClose={() => {
          if (previewDoc?.url && previewDoc.url.startsWith('blob:')) URL.revokeObjectURL(previewDoc.url);
          setPreviewDoc(null);
        }}
        wide
      >
        {previewDoc && (
          <div className="space-y-4">
            {previewDoc.mimeType.startsWith('image/') ? (
              <img src={previewDoc.url} alt={previewDoc.doc.title} referrerPolicy="no-referrer" className="w-full rounded-xl object-contain max-h-[65vh]" />
            ) : previewDoc.mimeType.includes('pdf') ? (
              <iframe src={previewDoc.url} title={previewDoc.doc.title} className="h-[65vh] w-full rounded-xl border border-[var(--border-subtle)] bg-[#120d15]" />
            ) : (
              <p className="text-sm text-[var(--text-secondary)] py-6 text-center">
                Aperçu direct non disponible pour ce format. Utilisez le bouton Télécharger ci-dessous.
              </p>
            )}
            <div className="flex justify-end gap-2 no-print">
              <Button variant="secondary" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                <span>Imprimer</span>
              </Button>
              {previewDoc.doc.hasBinary && (
                <Button variant="primary" size="sm" onClick={() => void handleDownload(previewDoc.doc)}>
                  <Download className="h-3.5 w-3.5" />
                  <span>Télécharger</span>
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Suppression définitive"
        itemLabel={deleteTarget?.title || ''}
        warning="Le fichier, ses versions archivées et sa fiche seront définitivement supprimés du serveur."
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handlePermanentDelete}
      />

      <CameraCaptureModal
        open={cameraOpen}
        title="Prendre une photo / numériser un document"
        contextLabel="Documents & Archives"
        onClose={() => setCameraOpen(false)}
        onCapture={(result) => {
          setCapturedMeta(result);
          setFile(compressedImageToFile(result));
          if (!title.trim()) {
            setTitle(`Photo ${new Date().toISOString().slice(0, 10)}`);
          }
          setCategory('SITE_PHOTO');
          setUploadOpen(true);
        }}
      />
    </div>
  );
}
