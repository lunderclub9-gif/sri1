import React, { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  Upload,
  Download,
  Eye,
  History,
  Trash2,
  X,
  RefreshCw,
  CalendarClock,
  Lock,
  Camera,
} from 'lucide-react';
import { ApiError, apiRequest, downloadAuthorizedFile, fetchAuthorizedBlobUrl } from '../api/client';
import { buildMobileDocumentId, compressedImageToFile, type CompressedImageResult } from '../services/cameraService';
import { enqueuePendingPhoto } from '../services/offlineStore';
import type { DocumentRecord, DocumentVersion } from '../types/domain';
import { CameraCaptureModal } from './CameraCaptureModal';
import { Button, Field, Modal, StatusText, inputCls } from './ui/Primitives';

interface Props {
  open: boolean;
  onClose: () => void;
  linkedType: 'PROJECT' | 'CUSTOMER' | 'ASSET' | 'INVOICE' | 'EMPLOYEE' | 'CONTRACT';
  linkedId: string;
  linkedLabel: string;
  canEdit?: boolean;
  defaultCategory?: DocumentRecord['category'];
}

const CATEGORY_LABELS: Record<DocumentRecord['category'], string> = {
  CONTRACT: 'Contrat / Accord',
  TECHNICAL_SHEET: 'Fiche technique',
  SITE_PHOTO: 'Photo chantier',
  INVOICE_PDF: 'Facture / Devis',
  HR_RESTRICTED: 'RH restreint',
  SAFETY: 'Sécurité / HSE',
  OTHER: 'Autre document',
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Impossible de lire le fichier sélectionné.'));
    reader.readAsDataURL(file);
  });
}

export function EntityDocumentsDrawer({
  open,
  onClose,
  linkedType,
  linkedId,
  linkedLabel,
  canEdit = true,
  defaultCategory = 'OTHER',
}: Props) {
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentRecord['category']>(defaultCategory);
  const [expiresAt, setExpiresAt] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [accessLevel, setAccessLevel] = useState<DocumentRecord['accessLevel']>('COMPANY');
  const [file, setFile] = useState<File | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [capturedMeta, setCapturedMeta] = useState<CompressedImageResult | null>(null);
  const [syncNotice, setSyncNotice] = useState('');

  const [previewDoc, setPreviewDoc] = useState<{ doc: DocumentRecord; url: string; mimeType: string } | null>(null);
  const [historyDoc, setHistoryDoc] = useState<DocumentRecord | null>(null);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [replaceDoc, setReplaceDoc] = useState<DocumentRecord | null>(null);
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [changeNote, setChangeNote] = useState('');

  const load = useCallback(async () => {
    if (!open || !linkedId) return;
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<DocumentRecord[]>(
        `/api/documents?linkedType=${encodeURIComponent(linkedType)}&linkedId=${encodeURIComponent(linkedId)}`
      );
      setDocs(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement documents.');
    } finally {
      setLoading(false);
    }
  }, [open, linkedType, linkedId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return () => {
      if (previewDoc?.url) URL.revokeObjectURL(previewDoc.url);
    };
  }, [previewDoc]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || (!file && !capturedMeta)) {
      setError('Veuillez renseigner un titre et sélectionner un fichier ou prendre une photo.');
      return;
    }
    setUploading(true);
    setError('');
    setSyncNotice('');
    const clientDocumentId = buildMobileDocumentId();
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
          title: title.trim(),
          category,
          fileName: docFileName,
          mimeType: docMimeType,
          contentBase64,
          linkedType,
          linkedId,
          linkedLabel,
          accessLevel: docAccessLevel,
          expiresAt: expiresAt || null,
          description: description.trim(),
          tags: tags.trim(),
        }),
      });
      setTitle('');
      setDescription('');
      setTags('');
      setExpiresAt('');
      setFile(null);
      setCapturedMeta(null);
      setShowUpload(false);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError && contentBase64) {
        const sizeBytes = capturedMeta?.sizeBytes || file?.size || Math.floor((contentBase64.length * 3) / 4);
        await enqueuePendingPhoto({
          id: clientDocumentId,
          clientDocumentId,
          title: title.trim(),
          category,
          fileName: docFileName,
          mimeType: docMimeType,
          contentBase64,
          sizeBytes,
          originalSizeBytes: capturedMeta?.originalSizeBytes || sizeBytes,
          linkedType,
          linkedId,
          linkedLabel,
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
        setTitle('');
        setDescription('');
        setTags('');
        setExpiresAt('');
        setFile(null);
        setCapturedMeta(null);
        setShowUpload(false);
        setSyncNotice('Hors ligne : photo enregistrée localement — envoi automatique dès le retour de la connexion.');
        return;
      }
      setError(err instanceof Error ? err.message : 'Échec du téléversement.');
    } finally {
      setUploading(false);
    }
  };

  const openPreview = async (doc: DocumentRecord) => {
    setError('');
    try {
      if (previewDoc?.url) URL.revokeObjectURL(previewDoc.url);
      const { url, mimeType } = await fetchAuthorizedBlobUrl(`/api/documents/${doc.id}/download`);
      setPreviewDoc({ doc, url, mimeType });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Aperçu non disponible.');
    }
  };

  const openHistory = async (doc: DocumentRecord) => {
    setHistoryDoc(doc);
    try {
      const list = await apiRequest<DocumentVersion[]>(`/api/documents/${doc.id}/versions`);
      setVersions(list);
    } catch {
      setVersions([]);
    }
  };

  const handleReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replaceDoc || !replaceFile) return;
    setUploading(true);
    setError('');
    try {
      const contentBase64 = await fileToBase64(replaceFile);
      await apiRequest(`/api/documents/${replaceDoc.id}/replace`, {
        method: 'POST',
        body: JSON.stringify({
          fileName: replaceFile.name,
          mimeType: replaceFile.type || 'application/octet-stream',
          contentBase64,
          changeNote: changeNote.trim() || 'Nouvelle version déposée',
        }),
      });
      setReplaceDoc(null);
      setReplaceFile(null);
      setChangeNote('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de remplacer le fichier.');
    } finally {
      setUploading(false);
    }
  };

  const handleTrash = async (doc: DocumentRecord) => {
    try {
      await apiRequest(`/api/documents/${doc.id}/trash`, { method: 'PATCH', body: JSON.stringify({ isTrashed: true }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur archivage document.');
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Documents liés — ${linkedLabel}`}
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l border-[var(--border-strong)] bg-[var(--bg-nav)]">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
              Documents & pièces jointes
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)] truncate">{linkedLabel}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canEdit && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setCameraOpen(true)}>
                  <Camera className="h-3.5 w-3.5" />
                  <span>Photo</span>
                </Button>
                <Button size="sm" variant="primary" onClick={() => setShowUpload((v) => !v)}>
                  <Upload className="h-3.5 w-3.5" />
                  <span>Ajouter</span>
                </Button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {syncNotice && (
            <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
              {syncNotice}
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
              {error}
            </div>
          )}

          {showUpload && canEdit && (
            <form
              onSubmit={handleUpload}
              className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4"
            >
              <p className="text-xs font-semibold text-[var(--text-primary)]">Nouveau document</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Titre du document">
                  <input
                    className={inputCls}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ex: Attestation assurance 2026"
                    required
                  />
                </Field>
                <Field label="Catégorie">
                  <select
                    className={inputCls}
                    value={category}
                    onChange={(e) => setCategory(e.target.value as DocumentRecord['category'])}
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Date d’expiration (optionnel)">
                  <input
                    type="date"
                    className={inputCls}
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                  />
                </Field>
                <Field label="Accès">
                  <select
                    className={inputCls}
                    value={category === 'HR_RESTRICTED' ? 'RESTRICTED_HR' : accessLevel}
                    onChange={(e) => setAccessLevel(e.target.value as DocumentRecord['accessLevel'])}
                    disabled={category === 'HR_RESTRICTED'}
                  >
                    <option value="COMPANY">Entreprise</option>
                    <option value="MANAGEMENT">Direction & Managers</option>
                    <option value="RESTRICTED_HR">RH restreint</option>
                  </select>
                </Field>
              </div>
              <Field label="Tags (séparés par virgule)">
                <input
                  className={inputCls}
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="Ex: assurance, réglementaire, 2026"
                />
              </Field>
              <Field label="Description / note">
                <input
                  className={inputCls}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Précisions utiles sur la pièce"
                />
              </Field>
              <Field label="Fichier (PDF, Word, Excel, image…) ou photo">
                {capturedMeta ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2">
                    <img src={capturedMeta.previewDataUrl} alt="Capture" className="h-12 w-12 rounded-lg object-cover shrink-0" />
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="font-medium text-[var(--text-primary)] truncate">{capturedMeta.fileName}</p>
                      <p className="text-[var(--text-muted)] font-mono-tabular">{formatSize(capturedMeta.sizeBytes)}</p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => { setCapturedMeta(null); setFile(null); }}>
                      Retirer
                    </Button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-[var(--text-secondary)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--accent)] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[var(--accent-on)] file:cursor-pointer"
                    required={!capturedMeta}
                  />
                )}
              </Field>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setShowUpload(false)}>
                  Annuler
                </Button>
                <Button size="sm" variant="primary" type="submit" disabled={uploading}>
                  {uploading ? 'Envoi…' : 'Enregistrer'}
                </Button>
              </div>
            </form>
          )}

          {loading ? (
            <p className="py-8 text-center text-sm text-[var(--text-secondary)]">Chargement…</p>
          ) : docs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-8 text-center">
              <FileText className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">Aucun document rattaché</p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Ajoutez des contrats, attestations, fiches techniques ou photos directement liés à cet élément.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {docs.map((doc) => {
                const isExpired = Boolean(doc.expiresAt && doc.expiresAt < new Date().toISOString().slice(0, 10));
                return (
                  <div
                    key={doc.id}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-[var(--text-primary)]">{doc.title}</span>
                          {doc.accessLevel === 'RESTRICTED_HR' && (
                            <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--warning)]" aria-label="Accès RH restreint" />
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)] truncate">
                          {CATEGORY_LABELS[doc.category]} · v{doc.version} · {formatSize(doc.sizeBytes)} · {doc.fileName}
                        </p>
                        {doc.expiresAt && (
                          <div className="mt-1 flex items-center gap-1.5 text-xs">
                            <CalendarClock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                            <StatusText
                              label={`Expire le ${doc.expiresAt}`}
                              tone={isExpired ? 'danger' : 'warning'}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
                      {doc.hasBinary && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => void openPreview(doc)}>
                            <Eye className="h-3.5 w-3.5" />
                            <span>Aperçu</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void downloadAuthorizedFile(`/api/documents/${doc.id}/download?download=1`, doc.fileName)}
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Télécharger</span>
                          </Button>
                        </>
                      )}
                      {canEdit && (
                        <Button size="sm" variant="ghost" onClick={() => setReplaceDoc(doc)}>
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Nouvelle version</span>
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => void openHistory(doc)}>
                        <History className="h-3.5 w-3.5" />
                        <span>Historique</span>
                      </Button>
                      {canEdit && (
                        <Button size="sm" variant="ghost" onClick={() => void handleTrash(doc)} className="text-[var(--danger)] ml-auto">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        title={previewDoc?.doc.title || 'Aperçu'}
        onClose={() => {
          if (previewDoc?.url) URL.revokeObjectURL(previewDoc.url);
          setPreviewDoc(null);
        }}
        wide
      >
        {previewDoc && (
          <div className="space-y-4">
            {previewDoc.mimeType.startsWith('image/') ? (
              <img src={previewDoc.url} alt={previewDoc.doc.title} className="max-h-[65vh] w-full rounded-xl object-contain bg-[var(--bg-input)]" />
            ) : previewDoc.mimeType.includes('pdf') ? (
              <iframe src={previewDoc.url} title={previewDoc.doc.title} className="h-[65vh] w-full rounded-xl border border-[var(--border-subtle)] bg-[#120d15]" />
            ) : (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-6 text-center space-y-3">
                <p className="text-sm text-[var(--text-secondary)]">
                  Aperçu intégré non pris en charge pour ce format ({previewDoc.doc.fileName}).
                </p>
                <Button
                  variant="primary"
                  onClick={() => void downloadAuthorizedFile(`/api/documents/${previewDoc.doc.id}/download?download=1`, previewDoc.doc.fileName)}
                >
                  <Download className="h-4 w-4" />
                  <span>Télécharger le fichier</span>
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Replace Version Modal */}
      <Modal open={Boolean(replaceDoc)} title={`Nouvelle version — ${replaceDoc?.title || ''}`} onClose={() => setReplaceDoc(null)}>
        <form onSubmit={handleReplace} className="space-y-4">
          <Field label="Nouveau fichier">
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods"
              onChange={(e) => setReplaceFile(e.target.files?.[0] || null)}
              className="w-full text-xs text-[var(--text-secondary)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--accent)] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[var(--accent-on)]"
              required
            />
          </Field>
          <Field label="Note de modification">
            <input
              className={inputCls}
              value={changeNote}
              onChange={(e) => setChangeNote(e.target.value)}
              placeholder="Ex: Avenant signé, mise à jour tarifs..."
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReplaceDoc(null)}>
              Annuler
            </Button>
            <Button variant="primary" type="submit" disabled={uploading || !replaceFile}>
              {uploading ? 'Mise à jour…' : 'Publier la nouvelle version'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Version History Modal */}
      <Modal open={Boolean(historyDoc)} title={`Historique des versions — ${historyDoc?.title || ''}`} onClose={() => setHistoryDoc(null)}>
        <div className="space-y-3">
          {versions.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">Aucune version précédente archivée (version actuelle v{historyDoc?.version}).</p>
          ) : (
            versions.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    v{v.version} · {v.fileName}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {v.uploadedBy} · {v.createdAt.slice(0, 10)} · {formatSize(v.sizeBytes)}
                    {v.changeNote ? ` · ${v.changeNote}` : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void downloadAuthorizedFile(`/api/documents/${historyDoc!.id}/versions/${v.id}/download`, v.fileName)}
                >
                  <Download className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))
          )}
        </div>
      </Modal>

      <CameraCaptureModal
        open={cameraOpen}
        title="Capturer une photo liée"
        contextLabel={linkedLabel}
        onClose={() => setCameraOpen(false)}
        onCapture={(result) => {
          setCapturedMeta(result);
          setFile(compressedImageToFile(result));
          if (!title.trim()) {
            setTitle(`Photo ${linkedLabel} (${new Date().toISOString().slice(0, 10)})`);
          }
          setCategory('SITE_PHOTO');
          setShowUpload(true);
        }}
      />
    </div>
  );
}
