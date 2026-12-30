import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ImagePlus,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import {
  Button,
  EmptyState,
  Field,
  LoadingRows,
  Modal,
  Panel,
  StatusText,
  inputCls,
} from '../ui/Primitives';

export interface CompanyProfile {
  id: string;
  name: string;
  legalForm: string;
  taxRegime: 'REEL_TVA' | 'IFU' | 'EXEMPT';
  rcNumber: string;
  nif: string;
  nis: string;
  aiNumber: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  logoDataUrl: string;
  currency: string;
  defaultTvaBps: number;
  invoicePrefix: string;
  quotePrefix: string;
  invoiceFooter: string;
  enabledModules: string[];
  defaultLanguage: string;
  autoBackupEnabled: boolean;
  autoBackupIntervalHours: number;
}

interface LicenseDevice {
  id: string;
  deviceFingerprint: string;
  deviceName: string;
  platform: 'WINDOWS' | 'ANDROID' | 'WEB';
  status: 'ACTIVE' | 'REPLACED' | 'REVOKED';
  activatedAt: string;
  lastSeenAt: string;
  replacedReason: string | null;
}

interface LicenseStatusResponse {
  companyId: string;
  enforced: boolean;
  validForUse: boolean;
  status:
    | 'ACTIVE'
    | 'GRACE_PERIOD'
    | 'EXPIRED'
    | 'INVALID_SIGNATURE'
    | 'REVOKED'
    | 'COMPANY_MISMATCH'
    | 'DEV_UNRESTRICTED'
    | 'NOT_ACTIVATED';
  reason: string;
  offlineResilient: boolean;
  daysUntilExpiry: number | null;
  graceDaysRemaining: number | null;
  publicKeyConfigured: boolean;
  license: {
    id: string;
    licenseKeyId: string;
    planCode: string;
    maxDevices: number;
    graceDays: number;
    issuedAt: string;
    expiresAt: string;
    lastVerifiedAt: string;
    activatedBy: string;
    activatedAt: string;
    features: string[];
  } | null;
  activeDeviceCount: number;
  maxDevices: number;
  devices: LicenseDevice[];
}

const MODULE_OPTIONS: Array<{ key: string; label: string; locked?: boolean }> = [
  { key: 'dashboard', label: 'Tableau de bord', locked: true },
  { key: 'projects', label: 'Chantiers & ateliers' },
  { key: 'crm', label: 'Clients & fournisseurs' },
  { key: 'finance', label: 'Finance & facturation' },
  { key: 'stock', label: 'Stocks & achats' },
  { key: 'planning', label: 'Planning & tâches' },
  { key: 'hr', label: 'Équipes & paie' },
  { key: 'assets', label: 'Flotte & équipements' },
  { key: 'documents', label: 'Documents' },
  { key: 'contracts', label: 'Contrats & accords' },
  { key: 'reports', label: 'Rapports & exports' },
  { key: 'admin', label: 'Administration', locked: true },
];

const TAX_REGIME_LABELS: Record<'REEL_TVA' | 'IFU' | 'EXEMPT', string> = {
  REEL_TVA: 'Régime réel avec TVA',
  IFU: 'Impôt forfaitaire unique (IFU)',
  EXEMPT: 'Exonéré de TVA',
};

const LICENSE_STATUS_META: Record<
  LicenseStatusResponse['status'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'accent' }
> = {
  ACTIVE: { label: 'Active (valide hors-ligne)', tone: 'success' },
  GRACE_PERIOD: { label: 'Période de grâce active', tone: 'warning' },
  EXPIRED: { label: 'Expirée', tone: 'danger' },
  INVALID_SIGNATURE: { label: 'Signature invalide', tone: 'danger' },
  REVOKED: { label: 'Révoquée', tone: 'danger' },
  COMPANY_MISMATCH: { label: 'Entreprise non concordante', tone: 'danger' },
  DEV_UNRESTRICTED: { label: 'Mode évaluation interne', tone: 'accent' },
  NOT_ACTIVATED: { label: 'Non activée', tone: 'warning' },
};

const MAX_LOGO_BYTES = 350 * 1024;
const ALLOWED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function toFormState(p: CompanyProfile) {
  return {
    name: p.name || '',
    legalForm: p.legalForm || '',
    taxRegime: p.taxRegime || 'REEL_TVA',
    rcNumber: p.rcNumber || '',
    nif: p.nif || '',
    nis: p.nis || '',
    aiNumber: p.aiNumber || '',
    address: p.address || '',
    phone: p.phone || '',
    email: p.email || '',
    website: p.website || '',
    logoDataUrl: p.logoDataUrl || '',
    currency: (p.currency || 'DZD').toUpperCase(),
    defaultTvaPct: String(Number(((p.defaultTvaBps || 0) / 100).toFixed(2))),
    invoicePrefix: p.invoicePrefix || 'FAC',
    quotePrefix: p.quotePrefix || 'DEV',
    invoiceFooter: p.invoiceFooter || '',
    enabledModules: Array.from(new Set([...(p.enabledModules || []), 'dashboard', 'admin'])),
    autoBackupEnabled: p.autoBackupEnabled !== false,
    autoBackupIntervalHours: String(p.autoBackupIntervalHours || 24),
  };
}

type FormState = ReturnType<typeof toFormState>;

interface CompanyLicensePanelProps {
  canManage: boolean;
  usersCount: number;
  backupsCount: number;
  onNavigateTab: (tab: 'users' | 'backups' | 'diagnostics') => void;
  onSaved?: () => void;
}

export const CompanyLicensePanel: React.FC<CompanyLicensePanelProps> = ({
  canManage,
  usersCount,
  backupsCount,
  onNavigateTab,
  onSaved,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [companyId, setCompanyId] = useState('');
  const [savedForm, setSavedForm] = useState<FormState | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);

  const [licenseStatus, setLicenseStatus] = useState<LicenseStatusResponse | null>(null);
  const [licenseToken, setLicenseToken] = useState('');
  const [activatingLicense, setActivatingLicense] = useState(false);

  const [replaceTarget, setReplaceTarget] = useState<LicenseDevice | null>(null);
  const [replaceName, setReplaceName] = useState('');
  const [replaceFingerprint, setReplaceFingerprint] = useState('');
  const [replacePlatform, setReplacePlatform] = useState<'WINDOWS' | 'ANDROID' | 'WEB'>('WINDOWS');
  const [replaceReason, setReplaceReason] = useState('');
  const [replacing, setReplacing] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const [profile, lic] = await Promise.all([
        apiRequest<CompanyProfile>('/api/companies/current'),
        apiRequest<LicenseStatusResponse>('/api/license/status'),
      ]);
      setCompanyId(profile.id);
      const next = toFormState(profile);
      setForm(next);
      setSavedForm(next);
      setLicenseStatus(lic);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger la configuration entreprise.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const dirty = useMemo(() => {
    if (!form || !savedForm) return false;
    return JSON.stringify(form) !== JSON.stringify(savedForm);
  }, [form, savedForm]);

  const onboardingSteps = useMemo(() => {
    const identityDone = Boolean(savedForm && savedForm.name.trim().length >= 2 && savedForm.address.trim() && savedForm.phone.trim());
    const fiscalDone = Boolean(savedForm && (savedForm.nif.trim() || savedForm.rcNumber.trim()) && savedForm.invoicePrefix.trim());
    const teamDone = usersCount >= 2;
    const backupDone = Boolean(savedForm?.autoBackupEnabled && backupsCount >= 1);
    const licenseDone = Boolean(licenseStatus && (licenseStatus.status === 'ACTIVE' || licenseStatus.status === 'GRACE_PERIOD'));
    return [
      {
        key: 'identity',
        label: 'Identité & coordonnées',
        detail: identityDone ? 'Raison sociale, adresse et téléphone renseignés.' : 'Complétez le nom, l’adresse et le téléphone.',
        done: identityDone,
        action: null as null | { label: string; tab: 'users' | 'backups' | 'diagnostics' },
      },
      {
        key: 'fiscal',
        label: 'Fiscalité & numérotation',
        detail: fiscalDone ? `Préfixes ${savedForm?.invoicePrefix} / ${savedForm?.quotePrefix} configurés.` : 'Renseignez le NIF/RC et les préfixes.',
        done: fiscalDone,
        action: null,
      },
      {
        key: 'team',
        label: 'Équipe & contrôle d’accès',
        detail: teamDone ? `${usersCount} utilisateur(s) rattaché(s) à cette entreprise.` : 'Ajoutez vos collaborateurs et attribuez leurs rôles.',
        done: teamDone,
        action: { label: 'Gérer l’équipe', tab: 'users' as const },
      },
      {
        key: 'backup',
        label: 'Sauvegardes locales',
        detail: backupDone ? `${backupsCount} sauvegarde(s) disponible(s).` : 'Activez la cadence auto et créez un premier point.',
        done: backupDone,
        action: { label: 'Sauvegardes', tab: 'backups' as const },
      },
      {
        key: 'license',
        label: 'Licence commerciale',
        detail: licenseDone
          ? `${licenseStatus?.license?.planCode || 'Commerciale'} active.`
          : licenseStatus?.enforced
            ? 'Activation requise avec un jeton signé.'
            : 'Mode évaluation interne actif.',
        done: licenseDone || Boolean(licenseStatus && !licenseStatus.enforced),
        action: null,
      },
    ];
  }, [savedForm, usersCount, backupsCount, licenseStatus]);

  const completedCount = onboardingSteps.filter((s) => s.done).length;

  const handleLogoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !form) return;
    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      setError('Format non autorisé. Utilisez une image PNG, JPEG ou WebP (SVG interdit par sécurité).');
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setError('Le logo dépasse la taille maximale de 350 Ko.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => (prev ? { ...prev, logoDataUrl: reader.result as string } : prev));
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const toggleModule = (key: string) => {
    if (!form || !canManage) return;
    if (key === 'dashboard' || key === 'admin') return;
    setForm((prev) => {
      if (!prev) return prev;
      const exists = prev.enabledModules.includes(key);
      const next = exists ? prev.enabledModules.filter((m) => m !== key) : [...prev.enabledModules, key];
      return { ...prev, enabledModules: Array.from(new Set([...next, 'dashboard', 'admin'])) };
    });
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || !canManage) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const tvaPct = Number(form.defaultTvaPct);
      const defaultTvaBps = Number.isFinite(tvaPct) && tvaPct >= 0 ? Math.round(tvaPct * 100) : 0;
      const interval = Math.max(1, Math.min(168, Math.round(Number(form.autoBackupIntervalHours) || 24)));
      const updated = await apiRequest<CompanyProfile>('/api/companies/current', {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name.trim(),
          legalForm: form.legalForm.trim(),
          taxRegime: form.taxRegime,
          rcNumber: form.rcNumber.trim(),
          nif: form.nif.trim(),
          nis: form.nis.trim(),
          aiNumber: form.aiNumber.trim(),
          address: form.address.trim(),
          phone: form.phone.trim(),
          email: form.email.trim(),
          website: form.website.trim(),
          logoDataUrl: form.logoDataUrl || '',
          currency: form.currency,
          defaultTvaBps,
          invoicePrefix: form.invoicePrefix.trim().toUpperCase(),
          quotePrefix: form.quotePrefix.trim().toUpperCase(),
          invoiceFooter: form.invoiceFooter.trim(),
          enabledModules: form.enabledModules,
          autoBackupEnabled: form.autoBackupEnabled,
          autoBackupIntervalHours: interval,
        }),
      });
      const next = toFormState(updated);
      setForm(next);
      setSavedForm(next);
      setMessage('Configuration et identité visuelle enregistrées pour cette entreprise.');
      window.dispatchEvent(new CustomEvent('rvt:company-updated'));
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de l’enregistrement des paramètres.');
    } finally {
      setSaving(false);
    }
  };

  const handleActivateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!licenseToken.trim()) return;
    setActivatingLicense(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ token: licenseToken.trim() }),
      });
      setLicenseToken('');
      setMessage('Licence commerciale vérifiée et activée pour cette entreprise.');
      await loadAll({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’activer ce jeton de licence.');
    } finally {
      setActivatingLicense(false);
    }
  };

  const handleReplaceDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replaceTarget) return;
    setReplacing(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest(`/api/license/devices/${replaceTarget.id}/replace`, {
        method: 'POST',
        body: JSON.stringify({
          newDeviceFingerprint: replaceFingerprint.trim(),
          newDeviceName: replaceName.trim(),
          platform: replacePlatform,
          reason: replaceReason.trim(),
        }),
      });
      setReplaceTarget(null);
      setReplaceName('');
      setReplaceFingerprint('');
      setReplaceReason('');
      setMessage('Appareil remplacé avec traçabilité dans le journal d’audit.');
      await loadAll({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Remplacement de l’appareil refusé.');
    } finally {
      setReplacing(false);
    }
  };

  if (loading || !form) return <LoadingRows count={4} />;

  const statusMeta = licenseStatus ? LICENSE_STATUS_META[licenseStatus.status] : LICENSE_STATUS_META.DEV_UNRESTRICTED;

  return (
    <div className="space-y-5">
      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--success)]/40 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success)]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{message}</span>
          </span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Fermer le message"
            className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Fermer l’alerte"
            className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Company Onboarding Checklist */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold">Préparation de l’entreprise</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Suivi de mise en service pour l’identifiant <span className="font-mono-tabular text-[var(--text-primary)]">{companyId}</span>.
            </p>
          </div>
          <span className="font-mono-tabular text-xs text-[var(--text-secondary)]">
            <strong className="text-[var(--text-primary)]">{completedCount}</strong> / {onboardingSteps.length} étape(s) prête(s)
          </span>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-input)]">
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${Math.round((completedCount / onboardingSteps.length) * 100)}%` }}
          />
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {onboardingSteps.map((step) => (
            <div key={step.key} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
              <div className="flex items-start gap-2.5 min-w-0">
                <CheckCircle2
                  className={`h-4 w-4 mt-0.5 shrink-0 ${step.done ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}`}
                />
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">{step.label}</div>
                  <div className="text-[var(--text-secondary)]">{step.detail}</div>
                </div>
              </div>
              {step.action && (
                <button
                  type="button"
                  onClick={() => onNavigateTab(step.action!.tab)}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  <span>{step.action.label}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </Panel>

      {/* Company Identity, Fiscal & Branding Customization */}
      <Panel className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div className="flex items-start gap-3">
            <Building2 className="h-5 w-5 text-[var(--accent-text)] mt-0.5 shrink-0" />
            <div>
              <h3 className="font-display text-base font-semibold">Identité, fiscalité &amp; personnalisation</h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Paramètres isolés propres à cette entreprise, appliqués aux factures, devis, contrats et exports.
              </p>
            </div>
          </div>
          {dirty && <StatusText label="Modifications non enregistrées" tone="warning" />}
        </div>

        <form onSubmit={handleSaveCompany} className="space-y-5">
          {/* Logo upload */}
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/50 p-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)]">
              {form.logoDataUrl ? (
                <img src={form.logoDataUrl} alt="Logo de l’entreprise" className="h-full w-full object-contain p-1" />
              ) : (
                <Building2 className="h-6 w-6 text-[var(--text-muted)]" />
              )}
            </div>
            <div className="flex-1 min-w-[200px] space-y-1">
              <div className="text-sm font-medium text-[var(--text-primary)]">Logo de l’entreprise</div>
              <p className="text-xs text-[var(--text-secondary)]">
                PNG, JPEG ou WebP uniquement (350 Ko max). Utilisé sur les documents imprimés et l’en-tête.
              </p>
            </div>
            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handleLogoSelected}
                />
                <Button variant="secondary" size="sm" type="button" onClick={() => fileInputRef.current?.click()}>
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span>{form.logoDataUrl ? 'Changer' : 'Importer'}</span>
                </Button>
                {form.logoDataUrl && (
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    onClick={() => setForm({ ...form, logoDataUrl: '' })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Retirer</span>
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Raison sociale">
              <input
                required
                disabled={!canManage}
                className={inputCls}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Forme juridique">
              <input
                disabled={!canManage}
                className={inputCls}
                value={form.legalForm}
                onChange={(e) => setForm({ ...form, legalForm: e.target.value })}
                placeholder="Ex. SARL, SPA, EURL"
              />
            </Field>
            <Field label="Régime fiscal">
              <select
                disabled={!canManage}
                className={inputCls}
                value={form.taxRegime}
                onChange={(e) => setForm({ ...form, taxRegime: e.target.value as FormState['taxRegime'] })}
              >
                {Object.entries(TAX_REGIME_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Devise principale">
              <select
                disabled={!canManage}
                className={`${inputCls} font-mono-tabular`}
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
              >
                <option value="DZD">DZD — Dinar algérien</option>
                <option value="EUR">EUR — Euro</option>
                <option value="USD">USD — Dollar US</option>
                <option value="MAD">MAD — Dirham marocain</option>
                <option value="TND">TND — Dinar tunisien</option>
              </select>
            </Field>
            <Field label="NIF">
              <input
                disabled={!canManage}
                className={`${inputCls} font-mono-tabular`}
                value={form.nif}
                onChange={(e) => setForm({ ...form, nif: e.target.value })}
              />
            </Field>
            <Field label="Registre de commerce (RC)">
              <input
                disabled={!canManage}
                className={`${inputCls} font-mono-tabular`}
                value={form.rcNumber}
                onChange={(e) => setForm({ ...form, rcNumber: e.target.value })}
              />
            </Field>
            <Field label="NIS">
              <input
                disabled={!canManage}
                className={`${inputCls} font-mono-tabular`}
                value={form.nis}
                onChange={(e) => setForm({ ...form, nis: e.target.value })}
              />
            </Field>
            <Field label="Article d’imposition (AI)">
              <input
                disabled={!canManage}
                className={`${inputCls} font-mono-tabular`}
                value={form.aiNumber}
                onChange={(e) => setForm({ ...form, aiNumber: e.target.value })}
              />
            </Field>
            <Field label="Préfixe factures">
              <input
                disabled={!canManage}
                maxLength={10}
                className={`${inputCls} font-mono-tabular uppercase`}
                value={form.invoicePrefix}
                onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value.toUpperCase() })}
                placeholder="FAC"
              />
            </Field>
            <Field label="Préfixe devis">
              <input
                disabled={!canManage}
                maxLength={10}
                className={`${inputCls} font-mono-tabular uppercase`}
                value={form.quotePrefix}
                onChange={(e) => setForm({ ...form, quotePrefix: e.target.value.toUpperCase() })}
                placeholder="DEV"
              />
            </Field>
            <Field label="TVA par défaut (%)">
              <input
                type="number"
                min="0"
                max="50"
                step="0.5"
                disabled={!canManage}
                className={`${inputCls} font-mono-tabular`}
                value={form.defaultTvaPct}
                onChange={(e) => setForm({ ...form, defaultTvaPct: e.target.value })}
              />
            </Field>
            <Field label="Langue de l’interface">
              <input disabled className={inputCls} value="Français (principal)" />
            </Field>
            <Field label="Téléphone">
              <input
                disabled={!canManage}
                className={`${inputCls} font-mono-tabular`}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </Field>
            <Field label="E-mail officiel">
              <input
                type="email"
                disabled={!canManage}
                className={inputCls}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Site web (https://...)">
              <input
                type="url"
                disabled={!canManage}
                className={inputCls}
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
                placeholder="https://entreprise.dz"
              />
            </Field>
            <Field label="Adresse du siège">
              <input
                disabled={!canManage}
                className={inputCls}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </Field>
          </div>

          <Field label="Pied de page des factures & devis">
            <textarea
              rows={2}
              disabled={!canManage}
              className={inputCls}
              value={form.invoiceFooter}
              onChange={(e) => setForm({ ...form, invoiceFooter: e.target.value })}
              placeholder="Ex. Paiement par virement bancaire sous 30 jours. RIB : …"
            />
          </Field>

          {/* Enabled Modules */}
          <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
            <div className="text-xs font-semibold text-[var(--text-primary)]">Modules activés pour cette entreprise</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {MODULE_OPTIONS.map((mod) => {
                const checked = form.enabledModules.includes(mod.key);
                return (
                  <label
                    key={mod.key}
                    className={`flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)]/40 px-3 py-2 text-xs ${
                      mod.locked || !canManage ? 'opacity-70' : 'cursor-pointer hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={mod.locked || !canManage}
                      checked={checked}
                      onChange={() => toggleModule(mod.key)}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    <span className="truncate text-[var(--text-primary)]">{mod.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Automatic backup cadence */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/60 p-4 flex flex-wrap items-center justify-between gap-4">
            <label className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={form.autoBackupEnabled}
                onChange={(e) => setForm({ ...form, autoBackupEnabled: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Activer les sauvegardes automatiques quotidiennes</span>
            </label>
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span>Fréquence (heures) :</span>
              <input
                type="number"
                min="1"
                max="168"
                disabled={!canManage || !form.autoBackupEnabled}
                value={form.autoBackupIntervalHours}
                onChange={(e) => setForm({ ...form, autoBackupIntervalHours: e.target.value })}
                className="w-20 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] font-mono-tabular"
              />
            </div>
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              {dirty && (
                <Button
                  variant="ghost"
                  type="button"
                  disabled={saving}
                  onClick={() => savedForm && setForm(savedForm)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Annuler</span>
                </Button>
              )}
              <Button variant="primary" type="submit" disabled={saving || !dirty}>
                <Save className="h-4 w-4" />
                <span>{saving ? 'Enregistrement…' : 'Enregistrer la configuration'}</span>
              </Button>
            </div>
          )}
        </form>
      </Panel>

      {/* Commercial Licensing & Authorized Devices */}
      <Panel className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div className="flex items-start gap-3">
            <KeyRound className="h-5 w-5 text-[var(--accent-text)] mt-0.5 shrink-0" />
            <div>
              <h3 className="font-display text-base font-semibold">Licence commerciale &amp; postes autorisés</h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Vérification asymétrique Ed25519 résiliente hors-ligne avec période de grâce. Aucune clé privée n’est stockée dans l’application.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <StatusText label={statusMeta.label} tone={statusMeta.tone} />
            <Button variant="ghost" size="sm" type="button" onClick={() => void loadAll({ silent: true })}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Actualiser</span>
            </Button>
          </div>
        </div>

        {licenseStatus && (
          <div className="grid gap-4 sm:grid-cols-4 border-b border-[var(--border-subtle)] pb-4 text-xs">
            <div>
              <div className="text-[var(--text-secondary)]">Formule</div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                {licenseStatus.license?.planCode || (licenseStatus.enforced ? 'Aucune' : 'INTERNE')}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Expiration</div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                {licenseStatus.license?.expiresAt ? licenseStatus.license.expiresAt.slice(0, 10) : 'Sans limite'}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Période de grâce</div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                {licenseStatus.license ? `${licenseStatus.license.graceDays} j` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Postes actifs</div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                {licenseStatus.activeDeviceCount} / {licenseStatus.maxDevices || '∞'}
              </div>
            </div>
          </div>
        )}

        {licenseStatus && (
          <p className="text-xs text-[var(--text-secondary)] flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent-text)] mt-0.5" />
            <span>{licenseStatus.reason}</span>
          </p>
        )}

        {canManage && (
          <form onSubmit={handleActivateLicense} className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/40 p-4">
            <Field label="Activer ou renouveler une licence signée (jeton JSON ou Base64)">
              <textarea
                rows={3}
                className={`${inputCls} font-mono-tabular text-xs`}
                value={licenseToken}
                onChange={(e) => setLicenseToken(e.target.value)}
                placeholder='{"payloadJson":"...","signatureB64":"..."}'
              />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[var(--text-muted)]">
                {licenseStatus?.publicKeyConfigured
                  ? 'Clé publique Ed25519 configurée sur le serveur.'
                  : 'Mode évaluation : définissez REVETEMENT_LICENSE_PUBLIC_KEY sur le serveur pour activer le contrôle strict.'}
              </span>
              <Button variant="primary" size="sm" type="submit" disabled={activatingLicense || !licenseToken.trim()}>
                <KeyRound className="h-3.5 w-3.5" />
                <span>{activatingLicense ? 'Vérification…' : 'Vérifier et activer'}</span>
              </Button>
            </div>
          </form>
        )}

        {/* Authorized Devices List */}
        <div className="space-y-3">
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">Appareils liés à la licence</h4>
          {!licenseStatus || licenseStatus.devices.length === 0 ? (
            <EmptyState
              title="Aucun poste enregistré"
              description="Les postes Windows, Android et Web apparaîtront ici dès qu’une licence commerciale sera activée et liée."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Appareil</th>
                    <th className="py-2 pr-3 font-medium">Plateforme</th>
                    <th className="py-2 pr-3 font-medium">Empreinte</th>
                    <th className="py-2 pr-3 font-medium">Statut</th>
                    <th className="py-2 pr-3 font-medium">Dernière vue</th>
                    {canManage && <th className="py-2 text-right font-medium">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {licenseStatus.devices.map((dev) => (
                    <tr key={dev.id}>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)] font-medium whitespace-nowrap">
                        {dev.deviceName}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)] whitespace-nowrap">{dev.platform}</td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-[var(--text-muted)] max-w-[140px] truncate">
                        {dev.deviceFingerprint}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <StatusText
                          label={dev.status === 'ACTIVE' ? 'Actif' : dev.status === 'REPLACED' ? 'Remplacé' : 'Révoqué'}
                          tone={dev.status === 'ACTIVE' ? 'success' : dev.status === 'REPLACED' ? 'neutral' : 'danger'}
                        />
                      </td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                        {dev.lastSeenAt.slice(0, 10)}
                      </td>
                      {canManage && (
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {dev.status === 'ACTIVE' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              type="button"
                              onClick={() => {
                                setReplaceTarget(dev);
                                setReplacePlatform(dev.platform);
                              }}
                            >
                              Remplacer
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>

      <Modal
        open={Boolean(replaceTarget)}
        title="Remplacer un appareil licencié"
        onClose={() => !replacing && setReplaceTarget(null)}
      >
        <form onSubmit={handleReplaceDevice} className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            L’ancien poste <strong className="text-[var(--text-primary)]">{replaceTarget?.deviceName}</strong> sera marqué comme remplacé et conservé dans le journal d’audit.
          </p>
          <Field label="Nom du nouvel appareil">
            <input
              required
              className={inputCls}
              value={replaceName}
              onChange={(e) => setReplaceName(e.target.value)}
              placeholder="Ex. PC Direction Atelier"
            />
          </Field>
          <Field label="Empreinte technique du nouvel appareil">
            <input
              required
              className={`${inputCls} font-mono-tabular`}
              value={replaceFingerprint}
              onChange={(e) => setReplaceFingerprint(e.target.value)}
              placeholder="Identifiant poste"
            />
          </Field>
          <Field label="Plateforme">
            <select
              className={inputCls}
              value={replacePlatform}
              onChange={(e) => setReplacePlatform(e.target.value as 'WINDOWS' | 'ANDROID' | 'WEB')}
            >
              <option value="WINDOWS">Windows</option>
              <option value="ANDROID">Android</option>
              <option value="WEB">Web</option>
            </select>
          </Field>
          <Field label="Motif du remplacement">
            <input
              required
              minLength={3}
              className={inputCls}
              value={replaceReason}
              onChange={(e) => setReplaceReason(e.target.value)}
              placeholder="Ex. Renouvellement matériel"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" type="button" disabled={replacing} onClick={() => setReplaceTarget(null)}>
              Annuler
            </Button>
            <Button variant="primary" type="submit" disabled={replacing}>
              {replacing ? 'Remplacement…' : 'Confirmer le remplacement'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
